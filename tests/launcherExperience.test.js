import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../electron/services/store.js';
import { searchProjects, mergeProjects, defaultAction, diagnose } from '../src/utils/launcher.js';
import { useLaunchFeedback } from '../src/composables/useLaunchFeedback.js';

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
