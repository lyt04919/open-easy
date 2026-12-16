import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../electron/services/store.js';
import { searchProjects, mergeProjects, defaultAction, diagnose } from '../src/utils/launcher.js';
import { useLaunchFeedback } from '../src/composables/useLaunchFeedback.js';
import { parsePortDraft, portLaunchMode, portRoles, portRetryOccupiedSet, resolvePortConflictTarget } from '../src/utils/portConfiguration.js';

test('rank exact, prefix, substring and fuzzy before personal preferences', () => {
  const names = ['Blog', 'Blog API', 'My Blog', 'Big long'];
  const rows = names.map((name,i) => ({ name, pinned: i > 1 }));
  assert.deepEqual(searchProjects(rows.reverse(), 'blog').map(p => p.name), names);
  const peers = [{}, { usage: { startedAt: 9 } }, { usage: { openedAt: 9, count: 2 } }, { pinned: true }]
    .map((p,id) => ({ ...p, id, name: 'Blog' }));
  assert.deepEqual(searchProjects(peers, 'blog').map(p => p.id), [3,2,1,0]);
});

test('linked portfolio metadata searchable without duplicate entries', () => {
  const list = mergeProjects([{ id: 'a', name: '项目管理', hostPorts: [8080], projectDir: '/tmp/base', tech: 'Vue' }],
    [{ linkedProjectId: 'a', name: 'work', tags: ['admin'] }, { id: 'b', kind: 'app' }]);
  assert.equal(list.length, 2);
  assert.equal(searchProjects(list, 'xmgl admin 8080 base vue work')[0].id, 'a');
});

test('100 project search latency', t => {
  const rows = Array.from({ length: 100 }, (_,id) => ({ name: '项目管理' + id, tags: ['管理'], frontendPort: 5000 + id }));
  const start = performance.now();
  const result = searchProjects(rows, 'xmgl 5099');
  const elapsed = performance.now() - start;
  t.diagnostic(elapsed.toFixed(2) + ' ms');
  assert.equal(result[0].frontendPort, 5099);
  assert.ok(elapsed < 50);
});

test('usage persists locally, is excluded from exports and clears independently', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oe-use-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(file);
  store.addProject({ id: 'demo', name: 'Demo', projectDir: dir, tags: ['one'] });
  store.recordUse('demo', 'start', 'hybrid');
  store.recordUse('demo', 'open');
  const loaded = new ConfigStore(file);
  const record = loaded.data.usage.demo;
  assert.equal(record.count, 2);
  assert.ok(record.startedAt && record.openedAt);
  assert.equal(record.mode, 'hybrid');
  assert.equal(JSON.parse(loaded.exportConfig()).usage, undefined);
  const before = structuredClone(loaded.getProjects());
  loaded.clearUsage();
  assert.deepEqual(new ConfigStore(file).data.usage, {});
  assert.deepEqual(loaded.getProjects(), before);
});

test('single activation dispatches by readiness and type', () => {
  const running = { status: 'running', frontendUrl: 'http://localhost' };
  assert.deepEqual([{ status: 'stopped' }, running, { ...running, waitingForReady: true },
    { status: 'starting' }, { status: 'running' }, { kind: 'app' }, { projectType: 'app' },
    { issue: '启动失败' }, { pathMissing: true }].map(defaultAction),
    ['start','web','progress','progress','detail','app','app','diagnose','diagnose']);
});

test('diagnosis only suggests matching recovery', () => {
  for (const [message, kind] of [['listen EADDRINUSE', 'port'], ['项目目录不存在', 'path'],
    ['Docker 引擎未运行', 'docker'], ['Cannot find module x', 'deps'], ['spawn node ENOENT', 'runtime'],
    ['env file .env not found', 'env'], ['unexpected exit', 'unknown']]) {
    assert.equal(diagnose(message).kind, kind);
  }
});

test('local restart hands the lock to the actual start handler after the stop IPC', async () => {
  const source = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
  const handler = (name, nextDeclaration) => source.slice(source.indexOf(`async function ${name}(`), source.indexOf(`\n${nextDeclaration}(`));
  const project = { id: 'local', name: 'Local', launchMode: 'local', status: 'running' };
  const feedback = useLaunchFeedback();
  const startingProjectIds = { value: new Set() };
  const projectProgressText = { value: {} };
  const calls = [];
  let finishStart;
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const api = {
    restartProject: async (id) => {
      calls.push(['stop for restart', id]);
      assert.ok(startingProjectIds.value.has(id));
      return { success: true, stoppedForRestart: true };
    },
    startProject: (id) => {
      calls.push(['start', id]);
      return new Promise(resolve => { finishStart = resolve; notifyStarted(); });
    }
  };
  const deps = { ...feedback, refreshGeneration: 0, projects: { value: [project] }, window: { electronAPI: api },
    startingProjectIds, projectProgressText, projectStartErrors: { value: {} }, stoppingProjectIds: { value: new Set() },
    startingText: { value: '' }, completeLaunch: feedback.finish, refreshProjects: async () => {} };
  const { handleStartProject, handleRestartProject } = new Function(...Object.keys(deps), `
    ${handler('handleStartProject', 'function handleRebuildStart')}
    ${handler('handleRestartProject', 'async function handleSleepAll')}
    return { handleStartProject, handleRestartProject };
  `)(...Object.values(deps));
  const restart = handleRestartProject(project);
  await Promise.race([restart, started]);
  assert.deepEqual(calls, [['stop for restart', 'local'], ['start', 'local']]);
  assert.equal(startingProjectIds.value.has(project.id), true);
  await handleStartProject(project); // A duplicate click must not acquire the new start lock.
  assert.equal(calls.length, 2);
  finishStart({ success: true, ready: true });
  await restart;
  assert.equal(project.status, 'running');
  assert.equal(startingProjectIds.value.has(project.id), false);
  assert.equal(projectProgressText.value[project.id], undefined);
});

function setupRecovery({ portfolio = false, project = {}, error = '端口 8080 已被占用', code = 'PORT_IN_USE', conflict = { role: 'backend', port: 8080 } } = {}) {
  const source = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('async function jobAction('), source.indexOf('\nconst baseFilterTabs'));
  const p = { id: 'app', key: portfolio ? 'portfolio:app' : 'app', backendPort: 8080, launchMode: 'local', portfolio, ...project };
  const feedback = useLaunchFeedback();
  const options = { build: true };
  feedback.begin(p.key, p, options);
  feedback.finish(p.key, { error, code, conflict });
  const projects = { value: portfolio ? [] : [p] };
  const portfolioItems = { value: portfolio ? [p] : [] };
  const calls = [];
  const updated = { ...p, customBackendPort: 8081, backendPort: 8081 };
  const save = (route, list) => async (payload) => {
    calls.push([route, payload]);
    const result = await deps.saveResult();
    if (!result || result.success === false) return result;
    list.value = [updated];
    return result;
  };
  const deps = { ...feedback, projects, portfolioItems, catalog: { value: [p] }, conflicts: { value: {} }, recoveringJobs: { value: new Set() },
    parsePortDraft, portLaunchMode, portRoles, portRetryOccupiedSet, resolvePortConflictTarget,
    saveResult: async () => true,
    handleUpdateConfig: save('saveLauncher', projects), handleUpdatePortfolioItem: save('savePortfolio', portfolioItems),
    handleStartProject: (...args) => calls.push(['startLauncher', ...args]),
    handleStartPortfolioItem: (...args) => calls.push(['startPortfolio', ...args]),
    handleStartInMode: (...args) => calls.push(['startInMode', ...args])
  };
  const action = new Function(...Object.keys(deps), `${handler}\nreturn jobAction;`)(...Object.values(deps));
  return { action, deps, feedback, p, calls, updated, options };
}

for (const portfolio of [false, true]) {
  test(`switch-port saves once, then starts the refreshed ${portfolio ? 'Portfolio item' : 'Launcher project'}`, async () => {
    const { action, deps, updated, options, calls } = setupRecovery({ portfolio });
    const args = { role: 'backend', port: 8081 };
    let resolve;
    deps.saveResult = () => new Promise(done => { resolve = done; });
    const attempt = action('switch-port', args);
    await action('switch-port', args);
    assert.deepEqual(calls, [[portfolio ? 'savePortfolio' : 'saveLauncher', { id: 'app', updates: {
      customBackendPort: 8081, portRetryContext: { targetMode: 'local', role: 'backend', expectedPort: 8080 }
    } }]]);
    resolve(true);
    await attempt;
    const expected = portfolio ? ['startPortfolio', updated] : ['startLauncher', updated, options];
    assert.deepEqual(calls[1], expected);
    assert.strictEqual(calls[1][1], updated);
  });
}

test('failed save keeps the same launch feedback; fixed Docker and occupied or invalid drafts never save', async () => {
  const { action, deps, feedback, p, calls } = setupRecovery();
  const job = feedback.jobs.value[p.key];
  deps.saveResult = async () => false;
  deps.conflicts.value = { 8082: { occupied: true } };
  for (const port of ['1e3', 8080, 8082, 65536]) await action('switch-port', { role: 'backend', port });
  assert.deepEqual(calls, []);
  await action('switch-port', { role: 'backend', port: 8081 });
  assert.equal(calls.length, 1);
  assert.strictEqual(feedback.jobs.value[p.key], job);
  assert.equal(feedback.visibleId.value, p.key);
  assert.equal(deps.recoveringJobs.value.size, 0);

  const fixed = setupRecovery({ project: { launchMode: 'docker', composePortSupport: { backend: 'fixed' } } });
  await fixed.action('switch-port', { role: 'backend', port: 8081 });
  assert.deepEqual(fixed.calls, []);
});

test('structured retry failure stays attached to the same job and never restarts', async () => {
  const { action, deps, feedback, p, calls } = setupRecovery({ project: { localOverrideSupport: { backend: 'file-writeback' } } });
  const job = feedback.jobs.value[p.key];
  const args = { role: 'backend', port: 8081 };
  await action('switch-port', { ...args, portRetryContext: { targetMode: 'docker', role: 'backend', expectedPort: 8080 } });
  assert.deepEqual(calls, []);
  assert.equal(job.portSaveFailure.code, 'PORT_RETRY_CONTEXT_MISMATCH');
  const res = { success: false, code: 'WRITEBACK_DRIFT', drift: { file: 'start.sh' }, rollbackFailedFiles: ['start.sh'] };
  deps.saveResult = async () => res;
  await action('switch-port', args);
  assert.deepEqual(job.portSaveFailure, res);
  assert.strictEqual(feedback.jobs.value[p.key], job);
  assert.equal(calls.length, 1);
});

test('missing local command offers Docker recovery only when Compose exists', async () => {
  for (const hasCompose of [true, false]) {
    const { action, p, calls } = setupRecovery({ project: { hasCompose }, code: 'COMMAND_REQUIRED', error: '请先配置本地启动命令' });
    await action('switch-docker');
    assert.deepEqual(calls, hasCompose ? [['startInMode', p, 'docker']] : []);
  }
  const read = (name) => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
  assert.match(read('components/LaunchFeedback.vue'), /kind === 'config' && \(job.project.hasCompose \|\| job.project.composePath\)[\s\S]*?'switch-docker'\)">切回成品模式 \(Docker\) 并启动/);
});

test('grid details do not bubble to launch, port labels are shared, and settings precede secondary context actions', () => {
  const read = (name) => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
  const icon = read('components/AppIcon.vue');
  assert.match(icon, /@click="handleClick"/);
  assert.match(icon, /@click.stop="\$emit\('open-detail', project, 'run'\)"[^>]*>\s*详情/);
  assert.match(icon, /formatPortPair\(props.project\)/);
  assert.match(read('components/PortfolioIconCard.vue'), /formatPortPair\(props.item\)/);
  const app = read('App.vue');
  const menu = app.slice(app.indexOf('<!-- Context Menu -->'), app.indexOf('<!-- Portfolio Context Menu -->'));
  assert.match(menu, /handleStartProject\(contextMenu.project\)[\s\S]*?openDetail\(contextMenu.project, 'run'\)[\s\S]*?openDetail\(contextMenu.project, 'settings'\)[\s\S]*?端口与启动设置[\s\S]*?handleOpenEditor/);
  assert.match(read('components/ProjectDetailModal.vue'), /activeTab === 'settings'" class="space-y-3">\s*<PortConfiguration/);
});

test('parallel progress, duplicate prevention, failure retry and readiness recovery', () => {
  const f = useLaunchFeedback();
  assert.ok(f.begin('a', {}));
  assert.ok(!f.begin('a', {}));
  f.begin('b', {});
  f.progress('a', 'checking');
  f.finish('a', { error: 'EADDRINUSE' });
  assert.equal(f.visibleId.value, 'a');
  assert.equal(f.jobs.value.a.problem.kind, 'port');
  assert.ok(f.begin('a', {}));
  assert.equal(f.jobs.value.a.error, undefined);
  f.finish('a', { success: true, ready: false });
  f.reconcile('a', { status: 'running', waitingForReady: true });
  assert.equal(f.jobs.value.a.state, 'waiting');
  f.reconcile('a', { status: 'running' });
  assert.equal(f.jobs.value.a.state, 'done');
  f.dismiss('a');
  assert.equal(f.visibleId.value, 'b');
});
