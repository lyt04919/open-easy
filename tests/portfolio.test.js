import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { ConfigStore, ICON_URI_PREFIX, resolveIconFile } from '../electron/services/store.js';
import {
  parseGitHubUrl,
  parseGitRemoteOrigin,
  fetchGitHubRepoMeta
} from '../electron/services/githubMetadata.js';
import {
  detectDesktopAppProject,
  scanWorkspaceDirectory
} from '../electron/services/portfolioScanner.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('ConfigStore migrates legacy v1 list defaultView to launchpad once and respects explicit v2 choice', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-v2-mig-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  try {
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        projects: [],
        settings: {
          themeMode: 'light',
          defaultView: 'list'
        }
      }),
      'utf8'
    );

    const store1 = new ConfigStore(cfgPath);
    assert.equal(store1.getSettings().defaultView, 'launchpad');
    const savedRaw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(savedRaw.schemaVersion, 2);

    // Explicit user override to list after v2 migration must persist
    store1.updateSettings({ defaultView: 'list' });
    const store2 = new ConfigStore(cfgPath);
    assert.equal(store2.getSettings().defaultView, 'list');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ConfigStore isolates portfolioItems, syncs launcher projects, protects shared icons, and round-trips export/import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-portfolio-'));
  const cfgPath1 = path.join(tmpDir, 'cfg1.json');
  const cfgPath2 = path.join(tmpDir, 'cfg2.json');

  try {
    const store = new ConfigStore(cfgPath1);
    store.addProject({
      id: 'launcher_1',
      name: 'My Web Service',
      projectDir: '/tmp/web-service',
      composePath: '/tmp/web-service/docker-compose.yml',
      tech: 'Vue',
      frontendPort: 5173,
      frontendUrl: 'http://localhost:5173',
      customIcon: TINY_PNG_DATA_URL,
      tags: ['工作']
    });

    const syncedProj = store.getProjects()[0];
    assert.ok(syncedProj.customIcon.startsWith(ICON_URI_PREFIX));
    const iconFile = resolveIconFile(store.iconsDir, syncedProj.customIcon);
    assert.ok(iconFile && fs.existsSync(iconFile.filePath));

    // Sync launcher projects to portfolio
    const syncRes1 = store.syncLauncherProjectsToPortfolio();
    assert.equal(syncRes1.addedCount, 1);
    assert.equal(store.getPortfolioItems().length, 1);
    assert.equal(store.getPortfolioItems()[0].linkedProjectId, 'launcher_1');

    // Re-sync is idempotent
    const syncRes2 = store.syncLauncherProjectsToPortfolio();
    assert.equal(syncRes2.addedCount, 0);
    assert.equal(syncRes2.linkedCount, 1);
    assert.equal(store.getPortfolioItems().length, 1);

    // Add app and github items with deduplication
    const appItem = store.addPortfolioItem({
      kind: 'app',
      name: 'OrbStack',
      appPath: '/Applications/OrbStack.app',
      tech: 'macOS App'
    });
    assert.ok(appItem.id);

    store.addPortfolioItem({
      kind: 'app',
      name: 'OrbStack Renamed',
      appPath: '/Applications/OrbStack.app/'
    });
    assert.equal(store.getPortfolioItems().length, 2, 'duplicate appPath should merge');

    const ghItem = store.addPortfolioItem({
      kind: 'github',
      name: 'open-easy',
      githubUrl: 'https://github.com/Owner/Repo',
      tech: 'Vue'
    });
    store.addPortfolioItem({
      kind: 'github',
      name: 'open-easy-dup',
      githubUrl: 'https://github.com/owner/repo.git'
    });
    assert.equal(store.getPortfolioItems().length, 3, 'duplicate GitHub repo should merge case-insensitively');
    assert.ok(ghItem.id);

    // Removing synced portfolio item must NOT remove launcher project or delete shared icon
    const syncedItemId = store.getPortfolioItems().find((i) => i.linkedProjectId === 'launcher_1').id;
    store.removePortfolioItem(syncedItemId);
    assert.equal(store.getProjects().length, 1, 'launcher project must stay intact');
    assert.equal(fs.existsSync(iconFile.filePath), true, 'shared customIcon must not be deleted while launcher still uses it');

    // Removing launcher project now cleans orphan icon
    store.removeProject('launcher_1');
    assert.equal(fs.existsSync(iconFile.filePath), false, 'orphan icon should be deleted once no project or portfolio item references it');

    // Export and import into fresh store preserves portfolioItems
    const exported = store.exportConfig();
    const store2 = new ConfigStore(cfgPath2);
    const imp = store2.importConfig(exported);
    assert.equal(imp.success, true);
    assert.equal(store2.getPortfolioItems().length, 2);

    // Legacy export without portfolioItems imports safely
    const legacyRes = store2.importConfig(JSON.stringify({ projects: [], settings: { defaultView: 'launchpad' } }));
    assert.equal(legacyRes.success, true);
    assert.equal(store2.getPortfolioItems().length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('githubMetadata parses URLs, reads .git/config remote origin, and handles API success and offline fallback', async () => {
  assert.equal(parseGitHubUrl('https://github.com/vuejs/core')?.fullName, 'vuejs/core');
  assert.equal(parseGitHubUrl('https://github.com/vuejs/core.git')?.canonicalUrl, 'https://github.com/vuejs/core');
  assert.equal(parseGitHubUrl('https://github.com/vuejs/core/tree/main/packages')?.fullName, 'vuejs/core');
  assert.equal(parseGitHubUrl('git@github.com:vuejs/core.git')?.canonicalUrl, 'https://github.com/vuejs/core');
  assert.equal(parseGitHubUrl('vuejs/core')?.canonicalUrl, 'https://github.com/vuejs/core');
  assert.equal(parseGitHubUrl('https://gitlab.com/org/repo'), null);
  assert.equal(parseGitHubUrl('not a url'), null);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-gitcfg-'));
  try {
    fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.git', 'config'),
      '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@github.com:acme/awesome-tool.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
      'utf8'
    );
    assert.equal(parseGitRemoteOrigin(tmpDir), 'https://github.com/acme/awesome-tool');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Mocked 200 API response
  const okRes = await fetchGitHubRepoMeta('https://github.com/acme/web-app', {
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        name: 'web-app',
        full_name: 'acme/web-app',
        description: 'Sample repo',
        html_url: 'https://github.com/acme/web-app',
        homepage: 'https://acme.dev',
        language: 'Vue',
        stargazers_count: 42,
        forks_count: 5,
        default_branch: 'main',
        updated_at: '2026-01-01T00:00:00Z'
      })
    })
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.fallback, false);
  assert.equal(okRes.data.tech, 'Vue');
  assert.equal(okRes.data.repoMeta.stars, 42);

  // Mocked 404 private repo fallback
  const fallbackRes = await fetchGitHubRepoMeta('acme/private-repo', {
    fetchImpl: async () => ({ ok: false, status: 404 })
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.fallback, true);
  assert.equal(fallbackRes.data.githubUrl, 'https://github.com/acme/private-repo');
});

test('portfolioScanner detects services, desktop apps, and git repos while skipping ignored dirs and tracking dedup', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-scan-'));
  try {
    // 1. Node web service
    const webDir = path.join(rootDir, 'my-web');
    fs.mkdirSync(webDir);
    fs.writeFileSync(
      path.join(webDir, 'package.json'),
      JSON.stringify({ name: 'my-web', scripts: { dev: 'vite' }, devDependencies: { vite: '^5.0.0', vue: '^3.4.0' } })
    );

    // 2. Electron desktop app with GitHub remote
    const desktopDir = path.join(rootDir, 'my-desktop-app');
    fs.mkdirSync(path.join(desktopDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(desktopDir, 'package.json'),
      JSON.stringify({ name: 'my-desktop-app', scripts: { dev: 'electron .' }, devDependencies: { electron: '^32.0.0' } })
    );
    fs.writeFileSync(
      path.join(desktopDir, '.git', 'config'),
      '[remote "origin"]\n\turl = https://github.com/acme/my-desktop-app.git\n'
    );

    // 3. Pure git repo without dev command
    const repoDir = path.join(rootDir, 'docs-repo');
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, '.git', 'config'),
      '[remote "origin"]\n\turl = git@github.com:acme/docs-repo.git\n'
    );

    // 4. Direct .app bundle
    const appBundle = path.join(rootDir, 'SampleTool.app');
    fs.mkdirSync(appBundle);

    // 5. Ignored folders
    fs.mkdirSync(path.join(rootDir, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, '.hidden-proj'), { recursive: true });
    fs.writeFileSync(path.join(rootDir, '.hidden-proj', 'package.json'), '{"name":"hidden"}');

    const det = detectDesktopAppProject(desktopDir);
    assert.equal(det.isApp, true);
    assert.equal(det.tech, 'Electron');

    const scanRes = scanWorkspaceDirectory(rootDir, {
      existingProjects: [{ id: 'l1', name: 'my-web', projectDir: webDir }],
      existingPortfolioItems: [{ id: 'pf1', kind: 'service', linkedProjectId: 'l1', projectDir: webDir }]
    });

    const names = scanRes.candidates.map((c) => c.name);
    assert.equal(names.includes('node_modules'), false);
    assert.equal(names.includes('.hidden-proj'), false);
    assert.equal(scanRes.candidates.length, 4);

    const webCand = scanRes.candidates.find((c) => c.name === 'my-web');
    assert.equal(webCand.kind, 'service');
    assert.equal(webCand.inLauncher, true);
    assert.equal(webCand.alreadyInPortfolio, true);

    const desktopCand = scanRes.candidates.find((c) => c.name === 'my-desktop-app');
    assert.equal(desktopCand.kind, 'app');
    assert.equal(desktopCand.githubUrl, 'https://github.com/acme/my-desktop-app');
    assert.equal(desktopCand.alreadyInPortfolio, false);

    const docsCand = scanRes.candidates.find((c) => c.name === 'docs-repo');
    assert.equal(docsCand.kind, 'github');
    assert.equal(docsCand.githubUrl, 'https://github.com/acme/docs-repo');

    const bundleCand = scanRes.candidates.find((c) => c.name === 'SampleTool');
    assert.equal(bundleCand.kind, 'app');
    assert.equal(bundleCand.appPath, appBundle);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('ConfigStore normalizes githubUrl, deduplicates service by composePath, and syncs frontendPort from frontendUrl', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-pf-norm-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  try {
    const store = new ConfigStore(cfgPath);

    const gh = store.addPortfolioItem({
      kind: 'github',
      name: 'Core',
      githubUrl: 'vuejs/core'
    });
    assert.equal(gh.githubUrl, 'https://github.com/vuejs/core');

    const updatedGh = store.updatePortfolioItem(gh.id, {
      githubUrl: 'git@github.com:vuejs/router.git'
    });
    assert.equal(updatedGh.githubUrl, 'https://github.com/vuejs/router');

    const svc1 = store.addPortfolioItem({
      kind: 'service',
      name: 'Stack A',
      projectDir: '/tmp/stack-a',
      composePath: '/tmp/stack-a/docker-compose.yml',
      frontendUrl: 'http://localhost:4173'
    });
    assert.equal(svc1.frontendPort, 4173);

    // Same composePath should merge instead of creating a duplicate
    store.addPortfolioItem({
      kind: 'service',
      name: 'Stack A Alias',
      composePath: '/tmp/stack-a/docker-compose.yml'
    });
    assert.equal(store.getPortfolioItems().filter((i) => i.kind === 'service').length, 1);

    // Updating frontendUrl syncs frontendPort when frontendPort is omitted
    const updatedSvc = store.updatePortfolioItem(svc1.id, { frontendUrl: 'http://localhost:8088' });
    assert.equal(updatedSvc.frontendPort, 8088);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('portfolioScanner scans past 200+ non-directory files and honors pnpm/yarn lockfiles for Electron', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-heavy-scan-'));
  try {
    for (let i = 0; i < 210; i++) {
      fs.writeFileSync(path.join(rootDir, `000_file_${String(i).padStart(3, '0')}.txt`), 'x');
    }

    const elecDir = path.join(rootDir, 'zzz-electron-pnpm');
    fs.mkdirSync(elecDir);
    fs.writeFileSync(path.join(elecDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0');
    fs.writeFileSync(
      path.join(elecDir, 'package.json'),
      JSON.stringify({ name: 'elec', scripts: { dev: 'electron .' }, devDependencies: { electron: '^32.0.0' } })
    );

    const yarnDir = path.join(rootDir, 'zzz-tauri-yarn');
    fs.mkdirSync(yarnDir);
    fs.writeFileSync(path.join(yarnDir, 'yarn.lock'), '');
    fs.writeFileSync(
      path.join(yarnDir, 'package.json'),
      JSON.stringify({ name: 'tauri', scripts: { 'tauri:dev': 'tauri dev' }, devDependencies: { '@tauri-apps/cli': '^2.0.0' } })
    );

    const scanRes = scanWorkspaceDirectory(rootDir);
    assert.equal(scanRes.candidates.length, 2);

    const elec = scanRes.candidates.find((c) => c.name === 'zzz-electron-pnpm');
    assert.equal(elec.kind, 'app');
    assert.equal(elec.launchCommand, 'pnpm dev');

    const tauri = scanRes.candidates.find((c) => c.name === 'zzz-tauri-yarn');
    assert.equal(tauri.kind, 'app');
    assert.equal(tauri.launchCommand, 'yarn tauri:dev');
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('Portfolio components avoid deep-watch poll resets and invalid Tailwind v3 utility classes', () => {
  const files = [
    '../src/components/PortfolioDetailModal.vue',
    '../src/components/PortfolioIconCard.vue',
    '../src/components/PortfolioListItem.vue',
    '../src/components/PortfolioView.vue',
    '../src/components/AddPortfolioModal.vue'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(src.includes('bg-indigo-500/12'), false, `${rel} must not use invalid bg-indigo-500/12`);
    assert.equal(src.includes('py-0.2'), false, `${rel} must not use invalid py-0.2`);
  }

  const detailSrc = fs.readFileSync(new URL('../src/components/PortfolioDetailModal.vue', import.meta.url), 'utf8');
  assert.equal(detailSrc.includes('[() => props.item?.id, () => props.item?.updatedAt]'), true);
  assert.equal(detailSrc.includes('deep: true'), false);
});

test('showInFinder uses open -R for .app bundles and rejects missing paths', async () => {
  const { showInFinder } = await import('../electron/services/editorOpener.js');
  await assert.rejects(() => showInFinder('/tmp/does-not-exist-12345.app'), /路径不存在/);

  const openerSrc = fs.readFileSync(new URL('../electron/services/editorOpener.js', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  assert.equal(openerSrc.includes("['-R', normalized]"), true);
  assert.equal(mainSrc.includes("normalized.toLowerCase().endsWith('.app') ? normalized : resolveDirectoryPath(trimmed)"), true);
});

test('electron/main.js avoids Electron app.getFileIcon crash and extractMacAppIcon extracts macOS app icons safely', async () => {
  const mainSrc = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  assert.equal(mainSrc.includes('app.getFileIcon('), false, 'electron/main.js must not call app.getFileIcon');
  assert.equal(mainSrc.includes('extractMacAppIcon('), true);

  const { extractMacAppIcon } = await import('../electron/services/macAppIcon.js');
  assert.equal(await extractMacAppIcon('/tmp/nonexistent-app-12345.app'), '');

  if (process.platform === 'darwin') {
    const sampleApp = ['/System/Applications/Notes.app', '/Applications/Safari.app', '/Applications/Open-Easy.app'].find((p) =>
      fs.existsSync(p)
    );
    if (sampleApp) {
      const dataUrl = await extractMacAppIcon(sampleApp, { size: 128 });
      assert.ok(
        dataUrl.startsWith('data:image/png;base64,iVBORw0KGgo'),
        `expected valid PNG data URL for ${sampleApp}`
      );
    }
  }
});

test('fetchGitHubReadme fetches raw or base64 README and falls back to local README.md', async () => {
  const { fetchGitHubReadme } = await import('../electron/services/githubMetadata.js');

  const rawRes = await fetchGitHubReadme('https://github.com/octocat/hello-world', {
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => 'text/plain; charset=utf-8' },
      text: async () => '# Hello World\n\nWelcome!'
    })
  });
  assert.equal(rawRes.ok, true);
  assert.equal(rawRes.source, 'github');
  assert.match(rawRes.content, /# Hello World/);

  const jsonRes = await fetchGitHubReadme('octocat/hello-world', {
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({
        encoding: 'base64',
        content: Buffer.from('## Base64 README\nOK', 'utf8').toString('base64')
      })
    })
  });
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.content, '## Base64 README\nOK');

  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-readme-'));
  try {
    fs.writeFileSync(path.join(localDir, 'README.md'), '# Local Fallback\nOffline ok', 'utf8');
    const fallbackRes = await fetchGitHubReadme('https://github.com/octocat/private-repo', {
      projectDir: localDir,
      fetchImpl: async () => ({ ok: false, status: 404 })
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.source, 'local');
    assert.match(fallbackRes.content, /Local Fallback/);
  } finally {
    fs.rmSync(localDir, { recursive: true, force: true });
  }
});

test('renderMarkdownToHtml renders markdown safely and resolves relative GitHub media', async () => {
  const { renderMarkdownToHtml } = await import('../src/utils/markdownRenderer.js');
  const md = [
    '# Title',
    '',
    '<!-- hidden comment -->',
    '<p align="center"><img src="https://img.shields.io/badge/Platform-macOS-black" alt="Platform" /></p>',
    '',
    'Text with <script>alert(1)</script> and **bold**.',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '[Docs](https://example.com) and [Bad](javascript:alert(1))',
    '![Shot](./docs/shot.png)'
  ].join('\n');

  const html = renderMarkdownToHtml(md, {
    githubUrl: 'https://github.com/octocat/hello-world',
    defaultBranch: 'main'
  });

  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(html.includes('<h1'), true);
  assert.equal(html.includes('<pre'), true);
  assert.equal(html.includes('data-external-href="https://example.com"'), true);
  assert.equal(html.includes('javascript:alert(1)'), false);
  assert.equal(
    html.includes('https://raw.githubusercontent.com/octocat/hello-world/main/docs/shot.png'),
    true
  );
  assert.equal(html.includes('hidden comment'), false);
  assert.equal(html.includes('text-center'), true);
  assert.equal(html.includes('<img src="https://img.shields.io/badge/Platform-macOS-black"'), true);
});

test('ConfigStore externalizes and caches portfolio READMEs locally and cleans up on remove', async () => {
  const { ConfigStore } = await import('../electron/services/store.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-readme-store-'));
  try {
    const store = new ConfigStore(path.join(tmpDir, 'config.json'));
    const added = store.addPortfolioItem({
      kind: 'github',
      name: 'demo-repo',
      githubUrl: 'https://github.com/octocat/hello-world',
      readme: '# Demo Repo\n\nCached locally!',
      readmeSource: 'github'
    });

    assert.equal(added.hasReadmeCache, true);
    assert.equal(added.readme, undefined);

    const cached = store.getPortfolioReadme(added.id);
    assert.equal(cached?.ok, true);
    assert.equal(cached?.cached, true);
    assert.match(cached?.content || '', /Cached locally!/);

    store.savePortfolioReadme(added.id, '# Updated README', 'github', 123456);
    const updated = store.getPortfolioReadme(added.id);
    assert.equal(updated?.content, '# Updated README');

    const readmeFile = path.join(tmpDir, 'readmes', `${added.id}.md`);
    assert.equal(fs.existsSync(readmeFile), true);

    store.removePortfolioItem(added.id);
    assert.equal(fs.existsSync(readmeFile), false);
    assert.equal(store.getPortfolioReadme(added.id), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Settings defaultSection, getStorageSummary, clearCachedReadmes, and README export/import round-trip', async () => {
  const { ConfigStore, DEFAULT_SETTINGS } = await import('../electron/services/store.js');
  assert.equal(DEFAULT_SETTINGS.defaultSection, 'launcher');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-settings-'));
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-settings-import-'));
  try {
    const store = new ConfigStore(path.join(tmpDir, 'config.json'));
    assert.equal(store.getSettings().defaultSection, 'launcher');
    store.updateSettings({ defaultSection: 'portfolio' });

    const reloaded = new ConfigStore(path.join(tmpDir, 'config.json'));
    assert.equal(reloaded.getSettings().defaultSection, 'portfolio');

    const ghItem = reloaded.addPortfolioItem({
      kind: 'github',
      name: 'gh-repo',
      githubUrl: 'https://github.com/octocat/hello-world',
      readme: '# Remote Cached README',
      readmeSource: 'github'
    });
    const manualItem = reloaded.addPortfolioItem({
      kind: 'app',
      name: 'my-app',
      appPath: '/Applications/MyApp.app',
      customIcon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      readme: '# My Manual Notes',
      readmeSource: 'manual'
    });

    const summaryBefore = reloaded.getStorageSummary();
    assert.equal(summaryBefore.portfolioCount, 2);
    assert.equal(summaryBefore.iconCount, 1);
    assert.ok(summaryBefore.iconBytes > 0);
    assert.equal(summaryBefore.readmeCount, 2);
    assert.ok(summaryBefore.readmeBytes > 0);
    assert.equal(summaryBefore.manualReadmeCount, 1);
    assert.equal(summaryBefore.cachedReadmeCount, 1);

    // Export & import round-trips local README files
    const exportedJson = reloaded.exportConfig();
    const storeImported = new ConfigStore(path.join(tmpDir2, 'config.json'));
    storeImported.importConfig(exportedJson);
    assert.equal(storeImported.getPortfolioReadme(ghItem.id)?.content, '# Remote Cached README');
    assert.equal(storeImported.getPortfolioReadme(manualItem.id)?.content, '# My Manual Notes');

    // Clear cached READMEs preserves manual introduction and deletes cached GitHub README
    const clearRes = reloaded.clearCachedReadmes();
    assert.equal(clearRes.clearedCount, 1);
    assert.equal(clearRes.keptManualCount, 1);
    assert.equal(reloaded.getPortfolioReadme(ghItem.id), null);
    assert.equal(reloaded.getPortfolioReadme(manualItem.id)?.content, '# My Manual Notes');

    const summaryAfter = reloaded.getStorageSummary();
    assert.equal(summaryAfter.readmeCount, 1);
    assert.equal(summaryAfter.cachedReadmeCount, 0);
    assert.equal(summaryAfter.manualReadmeCount, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});


test('scanWorkspaceDirectory identifies delivery and static projects without inferring a web service from scripts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-delivery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of ['delivery/app/service.jar', 'delivery/sql/init.sql', 'delivery/start.ps1', 'static/index.html', 'scripts/install.sh']) {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '');
  }
  const { candidates } = scanWorkspaceDirectory(dir);
  assert.deepEqual(candidates.map(({ name }) => name), ['delivery', 'static']);
  assert.equal(candidates[0].tech, 'Java');
  assert.equal(candidates[0].devCommand, '');
  assert.equal(candidates[0].frontendPort, null);
  assert.match(candidates[1].devCommand, /--bind 127\.0\.0\.1/);
});
