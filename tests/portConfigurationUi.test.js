import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { autoResolveBatchPortConflicts, detectConfiguredPortConflicts, getEffectiveBindings } from '../shared/portConflictPlanner.js';
import { bindingPorts, endpointPort, formatPortPair, importScanSelection, planScanPortConflicts, portDraftUpdates, portRetryOccupiedSet, previewPortDraft, resolvePortConflictTarget, showBackendPortBadge, suggestPortRetry, visiblePortRoles } from '../src/utils/portConfiguration.js';
import { inspectProjectPorts, trustedPortUpdates } from '../electron/services/projectPorts.js';
import { inspectComposeFile } from '../electron/services/composeParser.js';
import { ConfigStore } from '../electron/services/store.js';

const service = (id, overrides = {}) => ({
  id, name: id, kind: 'service', selected: true, launchMode: 'local',
  frontendPort: 5173, backendPort: 8000, activeRoles: ['frontend', 'backend'], ...overrides
});

test('Phase 2 scan compares existing and selected items, preserves linked authority and recommends around the other role', () => {
  const launcher = [service('blog', { backendPort: 8110 })];
  const linked = service('already', { inLauncher: true, linkedProjectId: 'blog', frontendPort: 1234 });
  const selected = service('selected', { portDraft: { backend: '5173' } });
  const other = service('other', { frontendPort: 5174, backendPort: 8111 });
  const unselected = service('unchecked', { selected: false, frontendPort: 5175 });
  const { planned, existing, byId } = planScanPortConflicts([linked, selected, other, unselected], launcher, []);
  assert.deepEqual(byId.get('selected').frontendConflicts.map(({ name }) => name), ['blog']);
  assert.equal(byId.get('selected').samePortConflict, true);
  assert.equal(byId.get('selected').resolvable, true);
  assert.equal(byId.get('already').resolvable, false);
  assert.equal(byId.has('unchecked'), false);
  const result = autoResolveBatchPortConflicts(planned, existing);
  assert.equal(result.resolvedCount, 2);
  assert.deepEqual(result.unresolvedIds, []);
  assert.equal(planned[0].customFrontendPort, 5175);
  assert.equal(planned[0].customBackendPort, 5176);
});

test('Phase 2 failed scan import keeps selection and port draft; only edited custom fields are submitted on retry', async () => {
  const selected = service('demo', { portDraft: { frontend: '5173', backend: '8200' }, portSources: { frontend: 'vite' }, hostPorts: [5173, 8000] });
  const linked = service('linked', { inLauncher: true, linkedProjectId: 'launcher', portDraft: { backend: '9999' } });
  const initial = structuredClone([selected, linked]);
  let sent;
  await assert.rejects(importScanSelection(async (payload) => {
    sent = payload;
    return { success: false, error: '保存失败：磁盘已满' };
  }, [selected, linked]), /磁盘已满/);
  assert.deepEqual([selected, linked], initial);
  for (const key of ['selected', 'portDraft', 'portSources', 'frontendPort', 'hostPorts', 'customFrontendPort']) assert.ok(!(key in sent[0]));
  assert.equal(sent[0].customBackendPort, 8200);
  assert.equal(sent[1].linkedProjectId, 'launcher');
  assert.ok(!('customBackendPort' in sent[1]));
  assert.deepEqual(await importScanSelection(async () => ({ success: true, addedCount: 2 }), [selected, linked]), { success: true, addedCount: 2 });
});

test('Phase 2 detail drafts preserve independently edited roles, explicit reset, and reject malformed input', () => {
  const saved = service('local', { detectedFrontendPort: 5173, detectedBackendPort: 8000, customFrontendPort: 5200, frontendPort: 5200,
    localBindings: [{ port: 5200, role: 'frontend', overridable: true }, { port: 8000, role: 'backend', overridable: true }]
  });
  const draft = { frontend: '', backend: '8123' };
  assert.deepEqual(portDraftUpdates(saved, draft), { customFrontendPort: null, customBackendPort: 8123 });
  assert.deepEqual(getEffectiveBindings(previewPortDraft(saved, draft)).map(({ port }) => port), [5173, 8123]);
  assert.deepEqual(portDraftUpdates({ ...saved, frontendPort: 5210, customFrontendPort: 5210 }, draft), { customFrontendPort: null, customBackendPort: 8123 });
  for (const port of ['-1', '0', '65536', '1.5', '1e3']) assert.throws(() => portDraftUpdates(saved, { backend: port }), /整数/);
});

test('Phase 2 Compose drafts replace rather than reserve old projected host ports and compact labels handle backend-only items', () => {
  const item = service('compose', { launchMode: 'docker', composePath: '/demo/compose.yml', frontendPort: 5200, customFrontendPort: 5200,
    detectedFrontendPort: 5173, backendPort: 8000, hostPorts: [5200, 8000, 5432], frontendServiceName: 'web', backendServiceName: 'api',
    composePortSupport: { frontend: 'env', backend: 'fixed' },
    parsedServices: [
      { name: 'web', role: 'frontend', ports: [{ host: 5173, envVar: 'WEB_PORT' }] },
      { name: 'api', role: 'backend', ports: [{ host: 8000 }] }
    ] });
  assert.deepEqual(getEffectiveBindings(previewPortDraft(item, { frontend: '5201', backend: '8200' })).map(({ port }) => port), [5201, 8000, 5432]);
  assert.deepEqual(bindingPorts(item), [5200, 8000, 5432]);
  assert.deepEqual(bindingPorts({ ...item, hostPorts: [] }), []);
  assert.equal(formatPortPair(item), ':5200 / :8000');
  assert.equal(formatPortPair({ frontendPort: null, backendPort: 8000 }), ':8000');
  assert.equal(formatPortPair({ frontendPort: 8000, backendPort: 8000 }), ':8000');
});

test('Phase 2 reselecting a linked project directory replaces old Compose detection through the authority record', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-port-rebind-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const oldDir = path.join(root, 'old');
  const newDir = path.join(root, 'new');
  fs.mkdirSync(oldDir);
  fs.mkdirSync(newDir);
  const composePath = path.join(oldDir, 'compose.yml');
  fs.writeFileSync(composePath, "services:\n  web:\n    ports: ['7171:80']\n");
  fs.writeFileSync(path.join(newDir, 'requirements.txt'), 'fastapi\n');
  const store = new ConfigStore(path.join(root, 'config.json'));
  store.addProject({ id: 'project', projectType: 'compose', projectDir: oldDir, composePath, launchMode: 'docker' });
  const item = store.addPortfolioItem({ linkedProjectId: 'project', kind: 'service', name: 'linked' });
  const previous = { ...item, ...store.getProjects()[0] };
  store.updatePortfolioItem(item.id, trustedPortUpdates({ projectDir: newDir }, previous));
  const updated = store.getProjects()[0];
  assert.equal(updated.composePath, '');
  assert.equal(updated.launchMode, 'local');
  assert.equal(updated.projectType, 'local');
  const { projection } = inspectProjectPorts(updated);
  assert.equal(projection.frontendPort, null);
  assert.equal(projection.backendPort, 8000);
  assert.equal(store.getPortfolioItems()[0].projectDir, newDir);
});

test('pure JAR command bindings are projected to the conflict dialog and update live in port drafts', (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-jar-conflict-'));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(projectDir, 'app.jar'), '');
  const project = { id: 'jar', projectDir, launchMode: 'local', devCommand: 'java -jar app.jar --server.port=8080' };
  const { projection } = inspectProjectPorts(project);
  const item = { ...project, ...projection };
  assert.equal(item.backendPort, null, 'this port is only known from the explicit launch command');
  assert.deepEqual(item.localBindings, [{ port: 8080, role: 'backend', source: 'local', overridable: true }]);
  const target = resolvePortConflictTarget(item, undefined, '端口 8080 已被占用');
  assert.equal(target.role, 'backend');
  assert.equal(target.overridable, true);

  const preview = previewPortDraft(item, { backend: '8081' });
  const occupied = new Map([[8081, [{ id: 'other', name: 'Other service' }]]]);
  assert.deepEqual(getEffectiveBindings(preview).map(({ port }) => port), [8081]);
  assert.equal(detectConfiguredPortConflicts(item, occupied).hasConflict, false);
  assert.equal(detectConfiguredPortConflicts(preview, occupied).backendConflicts[0]?.id, 'other');
  assert.equal(item.localBindings[0].port, 8080);
  for (const add of [true, false]) {
    const updates = trustedPortUpdates({ ...item, customBackendPort: 8081 }, project, { add });
    assert.ok(!Object.hasOwn(updates, 'localBindings'));
    assert.equal(updates.customBackendPort, 8081);
  }
});

test('local drafts retain unedited and fixed explicit bindings, and can add a port for an active role', () => {
  const project = { devCommand: 'vite --port=5173 & java -jar app.jar --server.port=8080', detectedFrontendPort: 5173 };
  const item = { ...project, ...inspectProjectPorts(project).projection };
  const expected = [{ port: 5174, role: 'frontend', source: 'local', overridable: true },
    { port: 8080, role: 'backend', source: 'local', overridable: false }];
  assert.equal(item.backendPort, null);
  assert.deepEqual(getEffectiveBindings(previewPortDraft(item, { frontend: '5174' })), expected);
  assert.deepEqual(getEffectiveBindings(previewPortDraft(item, { frontend: '5174', backend: '8081' })), expected);
  assert.deepEqual(getEffectiveBindings(previewPortDraft(item, { frontend: '1e3' })), item.localBindings);

  const unbound = { devCommand: 'node server.js' };
  const projected = { ...unbound, ...inspectProjectPorts(unbound).projection };
  assert.deepEqual(projected.localBindings, []);
  assert.deepEqual(getEffectiveBindings(previewPortDraft(projected, { frontend: '8081' })).map(({ port }) => port), [8081]);
});

test('retry identifies the conflicting role, reports ambiguity and respects mode support', () => {
  const project = service('dual');
  assert.deepEqual(resolvePortConflictTarget(project, { role: 'backend', port: 5173 }, '端口 5173 已被占用'), {
    role: 'frontend', source: 'local', conflictPort: 5173, currentPort: 5173, ambiguous: false, docker: false, overridable: true
  });
  assert.equal(resolvePortConflictTarget(project, { role: 'backend' }, '').role, 'backend');
  assert.equal(resolvePortConflictTarget(project, { port: '8000' }, '端口 5173 已被占用').role, 'backend');
  assert.equal(resolvePortConflictTarget(project, null, 'Error: listen EADDRINUSE: address already in use :::8000').role, 'backend');
  assert.equal(resolvePortConflictTarget(project, null, 'Port 8000 is already allocated').role, 'backend');
  assert.equal(resolvePortConflictTarget(project, null, 'Bind for 0.0.0.0:8000 failed: port is already allocated').role, 'backend');
  assert.equal(resolvePortConflictTarget(project, null, 'unknown port').ambiguous, true);
  assert.equal(resolvePortConflictTarget({ ...project, frontendPort: 8000 }, { port: 8000 }).ambiguous, true);
  assert.equal(resolvePortConflictTarget({ backendPort: 8000 }, null, '').role, 'backend');
  assert.equal(resolvePortConflictTarget({}, null, '').role, 'frontend');
  assert.equal(resolvePortConflictTarget({ ...project, localOverrideSupport: { backend: 'unsupported' } }, { role: 'backend' }).overridable, false);
  for (const mode of ['docker', 'docker-watch']) {
    const compose = { ...project, launchMode: mode, composePortSupport: { frontend: 'env', backend: 'fixed' } };
    assert.equal(resolvePortConflictTarget(compose, { role: 'frontend' }).overridable, true);
    assert.equal(resolvePortConflictTarget(compose, { role: 'backend' }).overridable, false);
  }
});

test('fixed Compose Redis and supplemental service bindings do not offer a frontend port replacement', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-compose-conflict-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const composePath = path.join(root, 'compose.yml');
  fs.writeFileSync(composePath, `services:
  web:
    image: nginx
    ports: ['\${WEB_PORT:-8080}:80', '9000:9000']
  redis:
    image: redis
    ports: ['6379:6379']
`);
  const inspected = inspectComposeFile(composePath);
  const config = { composePath, launchMode: 'docker', devCommand: 'java -jar app.jar --server.port=6379' };
  const project = { ...config, ...inspectProjectPorts(config, undefined, inspected).projection };
  assert.equal(project.localBindings[0]?.port, 6379, 'Docker must ignore conflicting local-mode bindings');
  assert.equal(project.composePortSupport.frontend, 'env');
  for (const [port, source] of [[6379, 'redis'], [9000, 'web'], [9999, undefined]]) {
    const error = `Bind for 0.0.0.0:${port} failed: port is already allocated`;
    for (const conflict of [null, { port, role: 'frontend' }]) {
      const target = resolvePortConflictTarget(project, conflict, error);
      assert.equal(target.role, null);
      assert.equal(target.conflictPort, port);
      assert.equal(target.source, source);
      assert.equal(target.ambiguous, false);
      assert.equal(target.overridable, false);
    }
  }
  const frontend = resolvePortConflictTarget(project, { port: 8080 });
  assert.equal(frontend.role, 'frontend');
  assert.equal(frontend.overridable, true);
  const preview = previewPortDraft(project, { frontend: '8081' });
  assert.deepEqual(getEffectiveBindings(preview).map(({ port }) => port), [8081, 9000, 6379]);
  assert.equal(resolvePortConflictTarget(preview, { port: 6379 }).overridable, false);
});

test('retry suggestions skip configured and listening ports, the failed binding, and wrap at 65535', () => {
  const project = service('target');
  const target = resolvePortConflictTarget(project, { role: 'frontend', port: 5173 });
  const occupied = portRetryOccupiedSet([project, service('launcher', { frontendPort: 5174 })],
    [service('portfolio', { frontendPort: 5175 })], { 5176: { occupied: true }, 5177: { occupied: false }, 5178: { occupied: true } }, 5173);
  assert.equal(suggestPortRetry(target, occupied), 5177);
  assert.equal(suggestPortRetry(target, occupied, 5177), 5179);
  assert.equal(portRetryOccupiedSet([], [], {}, 65535).has(65535), true);
  assert.equal(suggestPortRetry({ conflictPort: 65535 }, new Set([1024])), 1025);
  assert.equal(suggestPortRetry({}, new Set([3001])), 3002);
});

test('feedback exposes role selection, validation, fixed mapping guidance and settings', () => {
  const feedback = fs.readFileSync(new URL('../src/components/LaunchFeedback.vue', import.meta.url), 'utf8');
  assert.match(feedback, /v-if="initialTarget.ambiguous"/);
  assert.match(feedback, /:aria-invalid="Boolean\(portError\)"/);
  assert.match(feedback, /'switch-port', \{\s*role: target.role, port: newPort.value,\s*portRetryContext: \{ targetMode: portLaunchMode\(attemptedProject.value\), role: target.role, expectedPort: target.currentPort \}/);
  assert.match(feedback, /v-if="!portTarget.role">.*固定服务映射.*端口管理/);
  assert.match(feedback, /v-else-if="portTarget.docker">.*固定端口映射.*\$\{VAR\}/);
  assert.match(feedback, /'port-settings'\)">打开端口设置/);
});

test('Phase 2 preserves modal and IPC routing contracts for two-way refresh, restore and retry', () => {
  const read = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const app = read('App.vue');
  for (const fn of ['saveProjectChanges', 'handleUpdatePortfolioItem']) {
    const body = app.split(`async function ${fn}(`)[1].split('\nasync function ')[0];
    assert.match(body, /res && res\??\.success !== false/);
    assert.match(body, /await refreshProjects\(\{ includePortfolio: true \}\)/);
    assert.match(body, /return configSaveFailure\(res, portUpdate,/);
    assert.match(body, /return reportPortSave\(res, /);
  }
  assert.match(app, /if \(!portUpdate\) return false;\s*return \{ \.\.\.result, success: false,/);
  const scan = read('components/AddPortfolioModal.vue').split('async function importScannedSelected()')[1].split('// --- Tab 3')[0];
  assert.ok(scan.indexOf('await importScanSelection') < scan.indexOf("emit('close')"));
  assert.doesNotMatch(scan.split('catch (err)')[1], /emit\('close'\)|scanCandidates\.value\s*=/);
  const project = read('components/ProjectDetailModal.vue');
  assert.match(project, /props\.project\?\.frontendPort \?\? props\.project\?\.backendPort/);
  assert.doesNotMatch(project, /docker-watch|混合开发|localhost:3000/);
  const portfolio = read('components/PortfolioDetailModal.vue');
  assert.match(portfolio, /<PortConfiguration\s+v-if="form.kind === 'service'"/);
  const editor = read('components/PortConfiguration.vue');
  assert.match(editor, /persist\(\{ \[role\.custom\]: null \}/);
  assert.match(editor, /watch\(\(\) => props\.item\.id,/);
  assert.match(project, /showBackendPortBadge\(project, mainEntryPort\)/);
  assert.match(portfolio, /showBackendPortBadge\(item, mainEntryPort\)/);
});

test('single-role metadata filters hidden fields before parsing and retains historical and unknown roles', () => {
  const item = service('ledger', { rolePresence: { frontend: 'absent', backend: 'present' }, customFrontendPort: 3034, backendPort: 18080 });
  const ids = item => visiblePortRoles(item).map(role => role.id);
  assert.deepEqual(ids(item), ['backend']);
  assert.deepEqual(ids({ portRolesPresent: { frontend: true, backend: false } }), ['frontend']);
  assert.deepEqual(ids({ rolePresence: { frontend: 'unknown', backend: 'unknown' } }), ['frontend', 'backend']);
  assert.deepEqual(ids({}), ['frontend', 'backend']);
  assert.deepEqual(portDraftUpdates(item, { frontend: 'NOT A PORT', backend: '18085', customFrontendPort: 3035, rolePresence: {} }), { customBackendPort: 18085 });
  assert.deepEqual(portDraftUpdates(item, { frontend: '3035' }), {});
  assert.equal(resolvePortConflictTarget(item, { port: 3034 }).overridable, false);
});

test('file-backed conflict retry and preview honor actual bindings and keep fixed services fixed', () => {
  const local = service('ledger', { rolePresence: { frontend: 'absent', backend: 'present' }, localOverrideSupport: { backend: 'file-writeback' }, backendPort: 18080 });
  const docker = service('compose', { launchMode: 'docker', composePortSupport: { frontend: 'file', backend: 'none' },
    rolePresence: { frontend: 'present', backend: 'absent' }, frontendServiceName: 'web', frontendPort: 8080, hostPorts: [8080, 6379],
    parsedServices: [{ name: 'web', role: 'frontend', ports: [{ host: 8080 }] }, { name: 'redis', role: 'middleware', ports: [{ host: 6379 }] }] });
  for (const [item, port, role] of [[local, 18080, 'backend'], [docker, 8080, 'frontend']]) {
    const target = resolvePortConflictTarget(item, { port });
    assert.equal(target.role, role);
    assert.equal(target.overridable, true);
    assert.equal(suggestPortRetry(target, portRetryOccupiedSet([], [], { [port + 1]: { occupied: true } }, port, item)), port + 2);
    assert.equal(getEffectiveBindings(previewPortDraft(item, { [role]: port + 2 })).find(b => b.role === role).port, port + 2);
    assert.equal(getEffectiveBindings(item).find(b => b.role === role).port, port);
  }
  const fixed = resolvePortConflictTarget(docker, { port: 6379, role: 'frontend' });
  assert.equal(fixed.overridable, false);
  assert.equal(suggestPortRetry(fixed, new Set()), null);
});

test('both detail views suppress a backend badge when the actual entry already uses that port', () => {
  const item = service('ledger', { frontendPort: null, backendPort: 18080, rolePresence: { frontend: 'absent', backend: 'present' } });
  assert.equal(showBackendPortBadge(item, endpointPort('http://localhost:18080/health')), false);
  assert.equal(showBackendPortBadge(item, endpointPort('https://example.org')), false);
  const fullStack = service('web', { backendPort: 18080 });
  assert.equal(showBackendPortBadge(fullStack, endpointPort('http://localhost:18080/health')), false);
  assert.equal(showBackendPortBadge(fullStack, endpointPort('http://[::1]:5173/path')), true);
  assert.equal(endpointPort('https://localhost'), 443);
  assert.equal(endpointPort('not an endpoint'), null);
});
