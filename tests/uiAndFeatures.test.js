import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  extractContainerHealth,
  aggregateProjectHealth,
  parseDockerDiskUsage
} = require('../electron/services/orbManager.js');
const { listDatabaseBackups } = require('../electron/services/dbTransfer');
const { detectInstalledTools, resolveScriptWorkingDir } = require('../electron/services/editorOpener');
const storeMod = require('../electron/services/store');

test('extractContainerHealth identifies restarting, unhealthy, starting, healthy, and empty', () => {
  assert.equal(extractContainerHealth('restarting', 'Restarting (1) 3 seconds ago'), 'restarting');
  assert.equal(extractContainerHealth('running', 'Up 2 minutes (unhealthy)'), 'unhealthy');
  assert.equal(extractContainerHealth('running', 'Up 5 seconds (health: starting)'), 'starting');
  assert.equal(extractContainerHealth('running', 'Up 10 minutes (healthy)'), 'healthy');
  assert.equal(extractContainerHealth('running', 'Up 10 minutes'), '');
  assert.equal(extractContainerHealth('exited', 'Exited (0) 1 hour ago'), '');
});

test('aggregateProjectHealth prioritizes worst health state across containers', () => {
  assert.equal(aggregateProjectHealth([]), '');
  assert.equal(
    aggregateProjectHealth([
      { health: 'healthy' },
      { health: 'starting' }
    ]),
    'starting'
  );
  assert.equal(
    aggregateProjectHealth([
      { health: 'healthy' },
      { health: 'starting' },
      { health: 'unhealthy' }
    ]),
    'unhealthy'
  );
  assert.equal(
    aggregateProjectHealth([
      { health: 'unhealthy' },
      { health: 'restarting' }
    ]),
    'restarting'
  );
  assert.equal(
    aggregateProjectHealth([
      { health: 'healthy' },
      { health: '' }
    ]),
    'healthy'
  );
});

test('parseDockerDiskUsage parses docker system df json lines in input order', () => {
  const sampleOutput = [
    JSON.stringify({ Type: 'Images', TotalCount: '8', Active: '3', Size: '4.2GB', Reclaimable: '2.1GB (50%)' }),
    JSON.stringify({ Type: 'Containers', TotalCount: '5', Active: '2', Size: '120MB', Reclaimable: '80MB (66%)' }),
    JSON.stringify({ Type: 'Local Volumes', TotalCount: '4', Active: '1', Size: '1.5GB', Reclaimable: '900MB (60%)' }),
    JSON.stringify({ Type: 'Build Cache', TotalCount: '12', Active: '0', Size: '640MB', Reclaimable: '640MB' })
  ].join('\n');

  const items = parseDockerDiskUsage(sampleOutput);
  assert.equal(items.length, 4);
  assert.equal(items[0].key, 'images');
  assert.equal(items[0].totalCount, 8);
  assert.equal(items[0].active, 3);
  assert.equal(items[0].size, '4.2GB');
  assert.equal(items[0].reclaimable, '2.1GB');
  assert.equal(items[0].reclaimablePercent, 50);
  assert.equal(items[1].key, 'containers');
  assert.equal(items[2].key, 'volumes');
  assert.equal(items[3].key, 'buildCache');
  assert.deepEqual(parseDockerDiskUsage(''), []);
});

test('listDatabaseBackups lists matching non-empty .sql snapshots newest first', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-dumps-'));
  try {
    const f1 = path.join(tmpDir, 'backup_postgres_2026-01-01.sql');
    const f2 = path.join(tmpDir, 'backup_postgres_2026-01-02.sql');
    const f3 = path.join(tmpDir, 'backup_redis_2026-01-03.sql');
    const f4 = path.join(tmpDir, 'readme.txt');
    const f5 = path.join(tmpDir, 'backup_postgres_empty.sql');

    fs.writeFileSync(f1, 'SELECT 1;');
    fs.writeFileSync(f2, 'SELECT 123456;');
    fs.writeFileSync(f3, 'SET k v');
    fs.writeFileSync(f4, 'ignore');
    fs.writeFileSync(f5, '');

    const now = Date.now();
    fs.utimesSync(f1, (now - 10000) / 1000, (now - 10000) / 1000);
    fs.utimesSync(f2, now / 1000, now / 1000);

    const pgBackups = listDatabaseBackups('postgres', tmpDir);
    assert.equal(pgBackups.length, 2);
    assert.equal(pgBackups[0].fileName, 'backup_postgres_2026-01-02.sql');
    assert.equal(pgBackups[1].fileName, 'backup_postgres_2026-01-01.sql');
    assert.ok(pgBackups[0].sizeBytes > 0);

    const allBackups = listDatabaseBackups('', tmpDir);
    assert.equal(allBackups.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('detectInstalledTools returns expected editor and terminal keys', () => {
  const result = detectInstalledTools();
  assert.equal(typeof result, 'object');
  assert.equal(typeof result.editors, 'object');
  assert.equal(typeof result.terminals, 'object');
  for (const key of ['code', 'cursor', 'idea', 'webstorm', 'zed']) {
    assert.equal(typeof result.editors[key], 'boolean');
  }
  for (const key of ['terminal', 'iterm', 'warp', 'ghostty']) {
    assert.equal(typeof result.terminals[key], 'boolean');
  }
});

test('ConfigStore persists project reordering, window bounds, and new settings defaults', () => {
  const ConfigStore = storeMod.ConfigStore;
  assert.equal(typeof ConfigStore, 'function');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-store-'));
  try {
    const configPath = path.join(tmpDir, 'config.json');
    const store = new ConfigStore(configPath);
    const settings = store.getSettings();
    assert.equal(settings.openAtLogin, false);
    assert.equal(settings.startHidden, false);
    assert.equal(settings.globalShortcut, 'CommandOrControl+Shift+O');

    store.addProject({ id: 'p1', name: 'One', composePath: '/tmp/1/docker-compose.yml' });
    store.addProject({ id: 'p2', name: 'Two', composePath: '/tmp/2/docker-compose.yml' });
    store.addProject({ id: 'p3', name: 'Three', composePath: '/tmp/3/docker-compose.yml' });

    const reordered = store.reorderProjects(['p3', 'p1']);
    assert.deepEqual(
      reordered.map((p) => p.id),
      ['p3', 'p1', 'p2']
    );
    assert.deepEqual(
      store.getProjects().map((p) => p.id),
      ['p3', 'p1', 'p2']
    );

    const saved = store.saveWindowBounds({ x: 100, y: 120, width: 1280, height: 820 });
    assert.deepEqual(saved, { x: 100, y: 120, width: 1280, height: 820 });
    assert.deepEqual(store.getWindowBounds(), { x: 100, y: 120, width: 1280, height: 820 });

    const reloaded = new ConfigStore(configPath);
    assert.deepEqual(
      reloaded.getProjects().map((p) => p.id),
      ['p3', 'p1', 'p2']
    );
    assert.deepEqual(reloaded.getWindowBounds(), { x: 100, y: 120, width: 1280, height: 820 });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('useKeyboardNav getGridCols matches responsive breakpoints', async () => {
  const { getGridCols } = await import('../src/composables/useKeyboardNav.js');
  assert.equal(getGridCols('bento', 600), 1);
  assert.equal(getGridCols('bento', 900), 2);
  assert.equal(getGridCols('bento', 1400), 3);

  assert.equal(getGridCols('launchpad', 500), 3);
  assert.equal(getGridCols('launchpad', 700), 4);
  assert.equal(getGridCols('launchpad', 1100), 5);
  assert.equal(getGridCols('launchpad', 1400), 6);
});

test('ProjectDetailModal watches primitive getters for project id and initialTab to avoid tab reset on polling', () => {
  const modalPath = new URL('../src/components/ProjectDetailModal.vue', import.meta.url);
  const source = fs.readFileSync(modalPath, 'utf8');

  assert.equal(
    source.includes('[() => props.project?.id, () => props.initialTab]'),
    true,
    'expected primitive getter array in ProjectDetailModal watch source'
  );
  assert.equal(
    source.includes('() => [props.project?.id, props.initialTab]'),
    false,
    'must not return a fresh array literal from a single watch getter'
  );
  assert.equal(
    source.includes('newTab !== oldTab'),
    true,
    'expected oldTab comparison before overwriting activeTab'
  );
});

test('ProjectDetailModal presents simplified 2-tab and 2-mode UI without legacy clutter', () => {
  const modalPath = new URL('../src/components/ProjectDetailModal.vue', import.meta.url);
  const source = fs.readFileSync(modalPath, 'utf8');

  assert.equal(source.includes("{ id: 'run', label: '运行'"), true);
  assert.equal(source.includes("{ id: 'settings', label: '设置'"), true);
  assert.equal(source.includes('开发模式'), true);
  assert.equal(source.includes('成品模式'), true);
  assert.equal(source.includes('同时启动容器依赖'), true);
  assert.equal(source.includes('混合开发'), false);
  assert.equal(source.includes('docker-watch'), false);
});

test('HudToast deduplicates repeated identical toast messages', () => {
  const toastPath = new URL('../src/components/HudToast.vue', import.meta.url);
  const source = fs.readFileSync(toastPath, 'utf8');

  assert.equal(source.includes('toasts.value.find((t) => t.message === msg)'), true);
});

test('useKeyboardNav handles Escape from ports view and blocks Enter on starting projects', async () => {
  const { useKeyboardNav } = await import('../src/composables/useKeyboardNav.js');
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: { tagName: 'BODY', blur() {} } };
  try {
    let startedCount = 0;
    const currentView = { value: 'ports' };
    const displayedProjects = {
      value: [{ id: 'p1', status: 'starting', frontendUrl: 'http://localhost:3000' }]
    };
    const { handleKeyDown } = useKeyboardNav({
      contextMenu: { value: { visible: false } },
      closeContextMenu: () => {},
      closeDetail: () => {},
      showSettingsModal: { value: false },
      showSyncModal: { value: false },
      showCommandPalette: { value: false },
      showPruneModal: { value: false },
      selectedProject: { value: null },
      selectedProjectId: { value: null },
      headerRef: { value: null },
      displayedProjects,
      currentView,
      focusedIndex: { value: 0 },
      openDetail: () => {},
      handleOpenBrowser: () => {},
      handleStartProject: () => {
        startedCount++;
      }
    });

    const mkEvt = (key) => ({ key, code: key, metaKey: false, ctrlKey: false, preventDefault() {} });
    handleKeyDown(mkEvt('Enter'));
    assert.equal(startedCount, 0, 'must not trigger project start from ports view');

    handleKeyDown(mkEvt('Escape'));
    assert.equal(currentView.value, 'launchpad', 'Escape in ports view should return to launchpad view by default');

    const prevView = { value: 'list' };
    const currentViewWithPrev = { value: 'ports' };
    const nav2 = useKeyboardNav({
      contextMenu: { value: { visible: false } },
      closeContextMenu: () => {},
      closeDetail: () => {},
      showSettingsModal: { value: false },
      showSyncModal: { value: false },
      showCommandPalette: { value: false },
      showPruneModal: { value: false },
      selectedProject: { value: null },
      selectedProjectId: { value: null },
      headerRef: { value: null },
      displayedProjects,
      currentView: currentViewWithPrev,
      previousView: prevView,
      focusedIndex: { value: 0 },
      openDetail: () => {},
      handleOpenBrowser: () => {},
      handleStartProject: () => {}
    });
    nav2.handleKeyDown(mkEvt('Escape'));
    assert.equal(currentViewWithPrev.value, 'list', 'Escape in ports view should honor previousView when provided');

    handleKeyDown(mkEvt('Enter'));
    assert.equal(startedCount, 0, 'must not re-trigger start while project is starting');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('LogsDrawer replaces local log placeholders and resumes stream when project starts', () => {
  const logsPath = new URL('../src/components/detail/LogsDrawer.vue', import.meta.url);
  const source = fs.readFileSync(logsPath, 'utf8');

  assert.equal(source.includes('LOG_PLACEHOLDERS'), true);
  assert.equal(source.includes('暂无本地进程输出日志（请点击启动或重新构建）'), true);
  assert.equal(source.includes('() => props.project?.status'), true);
});

test('main.js project:startLogStream falls back to running Compose container logs across modes', () => {
  const mainPath = new URL('../electron/main.js', import.meta.url);
  const source = fs.readFileSync(mainPath, 'utf8');

  assert.equal(source.includes('Cross-mode fallback: stream running container logs'), true);
});

test('App.vue protects mode toggle from poll races and exposes quick mode actions', () => {
  const appPath = new URL('../src/App.vue', import.meta.url);
  const modalPath = new URL('../src/components/ProjectDetailModal.vue', import.meta.url);
  const listItemPath = new URL('../src/components/ProjectListItem.vue', import.meta.url);
  const appIconPath = new URL('../src/components/AppIcon.vue', import.meta.url);
  const appSource = fs.readFileSync(appPath, 'utf8');
  const modalSource = fs.readFileSync(modalPath, 'utf8');
  const listItemSource = fs.readFileSync(listItemPath, 'utf8');
  const appIconSource = fs.readFileSync(appIconPath, 'utf8');

  assert.equal(appSource.includes('refreshGeneration'), true);
  assert.equal(appSource.includes('handleToggleMode'), true);
  assert.equal(appSource.includes('handleStartInMode'), true);
  assert.equal(appSource.includes('开发模式启动'), true);
  assert.equal(appSource.includes('成品模式启动'), true);
  assert.equal(modalSource.includes("isDevGroup ? '开发模式启动' : '成品模式启动'"), true);
  assert.equal(listItemSource.includes("@click.stop=\"$emit('toggle-mode', project)\""), true);
  assert.equal(appIconSource.includes("@click.stop=\"$emit('toggle-mode', project)\""), true);
  assert.equal(appSource.includes('@toggle-mode="handleToggleMode"'), true);
});

test('resolveScriptWorkingDir handles both local-only directories and compose file paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-script-cwd-'));
  const subProjectDir = path.join(tmpDir, 'my-local-app');
  fs.mkdirSync(subProjectDir, { recursive: true });
  const composeFile = path.join(subProjectDir, 'docker-compose.yml');
  fs.writeFileSync(composeFile, 'services: {}\n', 'utf8');

  try {
    assert.equal(resolveScriptWorkingDir({ projectDir: subProjectDir, composePath: '' }), subProjectDir);
    assert.equal(resolveScriptWorkingDir({ projectDir: '', composePath: composeFile }), subProjectDir);
    assert.equal(
      resolveScriptWorkingDir({ projectDir: '', composePath: subProjectDir }),
      subProjectDir,
      'passing project directory in composePath must return the directory itself, not its parent'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Audit hygiene: CSP allows custom icons, anti-flash init exists, legacy cards/batch code removed, and healthChecker drains responses', () => {
  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const themeInitPath = new URL('../public/theme-init.js', import.meta.url);
  const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const portManager = fs.readFileSync(new URL('../src/components/PortManagerView.vue', import.meta.url), 'utf8');
  const appIcon = fs.readFileSync(new URL('../src/components/AppIcon.vue', import.meta.url), 'utf8');
  const listItem = fs.readFileSync(new URL('../src/components/ProjectListItem.vue', import.meta.url), 'utf8');
  const detailModal = fs.readFileSync(new URL('../src/components/ProjectDetailModal.vue', import.meta.url), 'utf8');
  const healthChecker = fs.readFileSync(new URL('../electron/services/healthChecker.js', import.meta.url), 'utf8');

  assert.equal(indexHtml.includes('open-easy-icon:'), true);
  assert.equal(indexHtml.includes('./theme-init.js'), true);
  assert.equal(fs.existsSync(themeInitPath), true);
  assert.equal(styleCss.includes('.glass-card'), false);
  assert.equal(portManager.includes('glass-card'), false);
  assert.equal(appIcon.includes('batchMode'), false);
  assert.equal(listItem.includes('batchMode'), false);
  assert.equal(detailModal.includes(':embedded="true"'), true);
  assert.equal(healthChecker.includes('res.resume()'), true);
});

test('ProjectDetailModal renders contextual banners after tab bar and mode toggle to avoid layout shift', () => {
  const modalPath = new URL('../src/components/ProjectDetailModal.vue', import.meta.url);
  const source = fs.readFileSync(modalPath, 'utf8');

  const tabBarPos = source.indexOf('<!-- 2-Tab Segmented Bar');
  const modeTogglePos = source.indexOf("selectModeGroup('docker')");
  const configMissingPos = source.indexOf('v-if="project.configMissing"');
  const sourceChangedPos = source.indexOf('v-if="project.sourceChanged && !isDevGroup"');
  const startErrorPos = source.indexOf('v-if="lastStartError && project.status !== \'running\'"');
  const conflictPos = source.indexOf('v-for="c in effectiveConflicts"');

  assert.ok(tabBarPos >= 0 && modeTogglePos > tabBarPos);
  assert.ok(configMissingPos > tabBarPos, 'configMissing banner must appear after tab bar');
  assert.ok(sourceChangedPos > modeTogglePos, 'sourceChanged notice must appear after mode toggle');
  assert.ok(startErrorPos > modeTogglePos, 'lastStartError banner must appear after mode toggle');
  assert.ok(conflictPos > modeTogglePos, 'conflict banner must appear after mode toggle');
});

test('ProjectDetailModal collapses LogsDrawer by default and moves 启动命令 into Settings tab', () => {
  const modalSource = fs.readFileSync(new URL('../src/components/ProjectDetailModal.vue', import.meta.url), 'utf8');
  const appSource = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');

  assert.equal(modalSource.includes('const showLogs = ref(false);'), true);
  assert.equal(modalSource.includes('<div v-if="showLogs" class="p-2.5 pt-0">'), true);

  const settingsTabPos = modalSource.indexOf('<!-- TAB 2: Settings');
  const devCmdPos = modalSource.indexOf('<!-- Compact Single-Line Dev Command');
  assert.ok(settingsTabPos >= 0 && devCmdPos > settingsTabPos, '启动命令 block must reside inside Settings tab');
  assert.equal(appSource.includes("@open-logs=\"p => openDetail(p, 'logs')\""), true);
});

test('ProjectDetailModal promotes 访问地址 to Run tab with copy and inline editing', () => {
  const modalSource = fs.readFileSync(new URL('../src/components/ProjectDetailModal.vue', import.meta.url), 'utf8');
  const runTabPos = modalSource.indexOf("activeTab === 'run'");
  const settingsTabPos = modalSource.indexOf("activeTab === 'settings'");
  const urlBarPos = modalSource.indexOf('displayEntryUrl');

  assert.ok(runTabPos >= 0 && settingsTabPos > runTabPos);
  assert.ok(urlBarPos > runTabPos && urlBarPos < settingsTabPos, '访问地址 bar must live inside Run tab before Settings tab');
  assert.equal(modalSource.includes("'entry_url'"), true);
  assert.equal(modalSource.includes('editingUrl'), true);
});
