import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { compileScript, parse } from '@vue/compiler-sfc';
import { createRenderer, nextTick } from 'vue';
import { portConfigUpdates, portSaveError, portSaveFeedback } from '../src/utils/portConfiguration.js';

// Compile the real SFC and mount it into an in-memory host. No Electron,
// filesystem writes, or browser globals are needed for these form flows.
const file = new URL('../src/components/PortConfiguration.vue', import.meta.url);
const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file.pathname });
assert.deepEqual(errors, []);
const source = compileScript(descriptor, { id: 'writeback-editor-test', inlineTemplate: true }).content
  .replace(/\bfrom (['"])([^'"]+)\1/g, (_, quote, specifier) =>
    `from ${JSON.stringify(specifier.startsWith('.') ? new URL(specifier, file).href : import.meta.resolve(specifier))}`);
const { default: PortConfiguration } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function element(tag, text = '') {
  return { tag, text, props: {}, children: [], parent: null };
}
function detach(node) {
  if (!node.parent) return;
  const siblings = node.parent.children;
  siblings.splice(siblings.indexOf(node), 1);
  node.parent = null;
}
const renderer = createRenderer({
  createElement: elementTag => element(elementTag), createText: text => element('#text', text), createComment: () => element('#comment'),
  setText: (node, text) => { node.text = text; },
  setElementText: (node, text) => { node.text = text; node.children = []; },
  patchProp: (node, key, _old, value) => { node.props[key] = value; },
  insert(node, parent, before) {
    detach(node);
    parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, node);
    node.parent = parent;
  },
  remove: detach, parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null
});
const walk = function* (node) { yield node; for (const child of node.children) yield* walk(child); };
const text = node => node.text + node.children.map(text).join('');
const backend = {
  id: 'ledger-fixture', rolePresence: { frontend: 'absent', backend: 'present' },
  portRolesPresent: { frontend: false, backend: true },
  originBackendPort: 18080, detectedBackendPort: 18085, backendPort: 18085, customBackendPort: 18085,
  customFrontendPort: 3034, staleInvalidOverrides: { frontend: 3034 },
  localOverrideSupport: { backend: 'file-writeback' },
  portWriteback: { backend: { writable: true, supportKind: 'file', target: { relFile: 'start-mac.sh', key: 'APP_PORT' } } }
};

function mount(t, { results = [], item = backend } = {}) {
  const root = element('root');
  const calls = [];
  const app = renderer.createApp(PortConfiguration, {
    item, save: async updates => {
      calls.push(updates);
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    }
  });
  app.mount(root);
  t.after(() => app.unmount());
  const inputs = () => [...walk(root)].filter(node => node.tag === 'input');
  return {
    calls, inputs, text: () => text(root),
    async type(value, index = 0) { inputs()[index].props.onInput({ target: { value } }); await nextTick(); },
    async click(label) {
      const button = [...walk(root)].find(node => node.tag === 'button' && text(node).includes(label));
      assert.ok(button, `missing button ${label}`);
      await button.props.onClick();
      await nextTick();
    }
  };
}

test('backend-only editor shows the origin and writeback target; stale cleanup is isolated from the draft', async t => {
  const view = mount(t, { results: [{ success: true }] });
  assert.equal(view.inputs().length, 1);
  assert.equal(view.inputs()[0].props.placeholder, '18080');
  assert.match(view.text(), /后端服务/);
  assert.doesNotMatch(view.text(), /前端界面|同步可确认的本机前端代理/);
  assert.match(view.text(), /将同步 start-mac.sh \(APP_PORT\)/);
  assert.match(view.text(), /前端端口 :3034/);
  await view.type('18087');
  await view.click('一键清理无效覆盖');
  assert.deepEqual(view.calls, [{ clearStaleOverrides: ['frontend'] }]);
  assert.equal(view.inputs()[0].props.value, '18087');
});

for (const failure of [false, { success: false, error: 'Store 拒绝保存' }, { success: false, error: '提交失败', rollbackFailedFiles: ['start-mac.sh'] }, new Error('IPC 断开')]) {
  test(`a failed save retains the exact draft (${failure?.error || failure?.message || 'false'})`, async t => {
    const view = mount(t, { results: [failure] });
    await view.type('18087');
    await view.click('保存端口');
    assert.deepEqual(view.calls, [{ customBackendPort: 18087 }]);
    assert.equal(view.inputs()[0].props.value, '18087');
    assert.match(view.text(), new RegExp(failure?.error || failure?.message || '端口配置保存失败'));
    if (failure?.rollbackFailedFiles) assert.match(view.text(), /回滚失败，请检查：start-mac.sh/);
  });
}

for (const [action, resolution] of [['保留手工修改', 'keep-manual'], ['强制恢复默认', 'force-restore']]) {
  test(`drift resolution only sends the affected role (${resolution})`, async t => {
    const view = mount(t, { results: [{ success: false, code: 'WRITEBACK_DRIFT', error: '源文件已修改',
      drift: { role: 'backend', file: 'start-mac.sh', originPort: 18080, currentFilePort: 18090 } }, { success: true }] });
    await view.type('18088');
    await view.click('恢复默认');
    assert.equal(view.inputs()[0].props.value, '18088');
    assert.match(view.text(), /start-mac.sh · 原端口 18080 · 当前文件端口 18090/);
    await view.click(action);
    assert.deepEqual(view.calls, [{ customBackendPort: null }, { customBackendPort: null, portSyncResolution: resolution }]);
    assert.doesNotMatch(view.text(), /端口配置与源文件不一致/);
  });
}

test('full-stack runtime/file editor explains the synchronization scope', t => {
  const view = mount(t, { item: { ...backend, rolePresence: { frontend: 'present', backend: 'present' }, portRolesPresent: { frontend: true, backend: true },
    localOverrideSupport: { frontend: 'cli+env', backend: 'file-writeback' }, staleInvalidOverrides: {} } });
  assert.equal(view.inputs().length, 2);
  assert.match(view.text(), /启动时注入命令参数与环境变量，不修改源文件/);
  assert.match(view.text(), /同步可确认的本机前端代理与环境变量/);
});

test('both App save routes preserve structured failures and emit just one synchronization toast on success', async () => {
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
  const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end));
  const testApp = new Function('window', 'portConfigUpdates', 'portSaveError', 'portSaveFeedback', 'toast', 'refreshProjects', `
    let refreshGeneration = 0;
    ${section('function configSaveFailure(', 'async function handleUpdateUrl(')}
    ${section('async function handleUpdatePortfolioItem(', 'async function handleRemovePortfolioItem(')}
    return [saveProjectChanges, (id, updates) => handleUpdatePortfolioItem({ id, updates })];
  `);
  for (const route of [0, 1]) {
    const result = { success: false, error: '漂移', code: 'WRITEBACK_DRIFT', drift: { role: 'backend' }, rollbackFailedFiles: ['start.sh'] };
    const responses = [false, result, { success: true, syncedFiles: ['start.sh'], proxySyncedFiles: ['frontend/.env'], proxySkippedReason: '跳过一个已手改节点' }];
    const toastCalls = [];
    const refreshes = [];
    const request = async () => responses.shift();
    const save = testApp({ electronAPI: { updateProject: request, updatePortfolioItem: request } }, portConfigUpdates, portSaveError, portSaveFeedback,
      (_, message) => toastCalls.push(message), async opts => refreshes.push(opts))[route];
    const updates = { customBackendPort: 8081 };
    assert.equal((await save('app', updates)).success, false);
    assert.deepEqual(await save('app', updates), result);
    assert.equal((await save('app', updates)).success, true);
    assert.deepEqual(refreshes, [{ includePortfolio: true }]);
    assert.equal(toastCalls.length, 3);
    assert.match(toastCalls[1], /回滚失败，请检查：start.sh/);
    assert.match(toastCalls[2], /已同步端口：start.sh；已同步代理：frontend\/\.env；代理提示：跳过一个已手改节点/);
  }
});
