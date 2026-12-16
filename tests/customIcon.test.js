import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ConfigStore, ICON_URI_PREFIX, resolveIconFile } from '../electron/services/store.js';

const MOCK_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('ConfigStore externalizes custom icons, cleans up orphans, and re-inlines on export/import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-icon-test-'));
  const tmpFile = path.join(tmpDir, 'config.json');
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-icon-import-'));
  const tmpFile2 = path.join(tmpDir2, 'config.json');

  try {
    const store = new ConfigStore(tmpFile);
    store.addProject({
      id: 'icon_test_project',
      name: 'icon-test-project',
      composePath: '/tmp/test/docker-compose.yml',
      tech: 'Docker',
      frontendPort: 3000,
      frontendUrl: 'http://localhost:3000'
    });

    // 1. Update with custom emoji & gradient
    const updated1 = store.updateProject('icon_test_project', {
      customEmoji: '🚀',
      customBgGradient: 'linear-gradient(135deg, #10b981, #064e3b)'
    });
    assert.strictEqual(updated1.customEmoji, '🚀');
    assert.strictEqual(updated1.customBgGradient, 'linear-gradient(135deg, #10b981, #064e3b)');

    // 2. Verify emoji persistence across new store instance
    const reloadedStore1 = new ConfigStore(tmpFile);
    const p1 = reloadedStore1.getProjects().find((p) => p.id === 'icon_test_project');
    assert.strictEqual(p1.customEmoji, '🚀');
    assert.strictEqual(p1.customBgGradient, 'linear-gradient(135deg, #10b981, #064e3b)');

    // 3. Update with custom image data URL -> externalized to icons/ directory
    store.updateProject('icon_test_project', {
      customIcon: MOCK_PNG_DATA_URL,
      customEmoji: null
    });

    const reloadedStore2 = new ConfigStore(tmpFile);
    const p2 = reloadedStore2.getProjects().find((p) => p.id === 'icon_test_project');
    assert.ok(p2.customIcon.startsWith(ICON_URI_PREFIX), `expected icon URI, got ${p2.customIcon}`);
    assert.strictEqual(p2.customEmoji, null);

    const rawConfig = fs.readFileSync(tmpFile, 'utf8');
    assert.strictEqual(rawConfig.includes('data:image/png;base64,'), false, 'config.json must not inline base64 icon');

    const resolvedIcon = resolveIconFile(store.iconsDir, p2.customIcon);
    assert.ok(resolvedIcon && fs.existsSync(resolvedIcon.filePath), 'externalized icon file must exist on disk');

    // 4. Verify exportConfig re-inlines base64 and importConfig externalizes into destination store
    const exportedJson = reloadedStore2.exportConfig();
    const exportedObj = JSON.parse(exportedJson);
    assert.strictEqual(exportedObj.projects[0].customIcon, MOCK_PNG_DATA_URL);

    const store2 = new ConfigStore(tmpFile2);
    const importRes = store2.importConfig(exportedJson);
    assert.strictEqual(importRes.success, true);
    const p2Imported = store2.getProjects().find((p) => p.id === 'icon_test_project');
    assert.ok(p2Imported.customIcon.startsWith(ICON_URI_PREFIX));
    const resolved2 = resolveIconFile(store2.iconsDir, p2Imported.customIcon);
    assert.ok(resolved2 && fs.existsSync(resolved2.filePath), 'imported icon file must exist in target store icons dir');

    // 5. Reset custom icon -> deletes orphaned icon file
    store.updateProject('icon_test_project', {
      customIcon: null,
      customEmoji: null,
      customBgGradient: null,
      customTech: null
    });

    const reloadedStore3 = new ConfigStore(tmpFile);
    const p3 = reloadedStore3.getProjects().find((p) => p.id === 'icon_test_project');
    assert.strictEqual(p3.customIcon, null);
    assert.strictEqual(p3.customEmoji, null);
    assert.strictEqual(fs.existsSync(resolvedIcon.filePath), false, 'orphaned icon file should be removed on reset');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('ConfigStore automatically migrates legacy inline base64 icons on load', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-icon-migrate-'));
  const cfgPath = path.join(tmpDir, 'config.json');

  try {
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        projects: [
          {
            id: 'LegacyApp',
            name: 'LegacyApp',
            composePath: '/tmp/legacy/docker-compose.yml',
            customIcon: MOCK_PNG_DATA_URL
          }
        ],
        settings: {}
      }),
      'utf8'
    );

    const store = new ConfigStore(cfgPath);
    const proj = store.getProjects()[0];
    assert.ok(proj.customIcon.startsWith(ICON_URI_PREFIX));
    const resolved = resolveIconFile(store.iconsDir, proj.customIcon);
    assert.ok(resolved && fs.existsSync(resolved.filePath));
    assert.strictEqual(fs.readFileSync(cfgPath, 'utf8').includes('data:image/png;base64,'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveIconFile rejects traversal attempts, wrong schemes, and non-image extensions', () => {
  const iconsDir = path.join(os.tmpdir(), 'open-easy-icons-security-check');
  const valid = resolveIconFile(iconsDir, 'open-easy-icon://icon/MyProj-1234abcd.png');
  assert.ok(valid);
  assert.strictEqual(valid.filePath, path.resolve(iconsDir, 'MyProj-1234abcd.png'));
  assert.strictEqual(valid.mimeType, 'image/png');

  assert.strictEqual(resolveIconFile(iconsDir, 'open-easy-icon://icon/../../etc/passwd.png'), null);
  assert.strictEqual(resolveIconFile(iconsDir, 'open-easy-icon://icon/%2e%2e/secret.png'), null);
  assert.strictEqual(resolveIconFile(iconsDir, 'open-easy-icon://icon/%2e%2e%2fsecret.png'), null);
  assert.strictEqual(resolveIconFile(iconsDir, 'open-easy-icon://icon/payload.js'), null);
  assert.strictEqual(resolveIconFile(iconsDir, 'file:///tmp/evil.png'), null);
});
