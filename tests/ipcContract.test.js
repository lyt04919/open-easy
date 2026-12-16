import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

function collectFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(fullPath);
    }
  }
  return out;
}

test('every IPC channel invoked in preload.cjs has a matching ipcMain.handle in main.js', () => {
  const preloadSrc = fs.readFileSync(path.resolve('electron/preload.cjs'), 'utf8');
  const mainSrc = fs.readFileSync(path.resolve('electron/main.js'), 'utf8');

  const invokedChannels = new Set();
  for (const m of preloadSrc.matchAll(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g)) {
    invokedChannels.add(m[1]);
  }

  const handledChannels = new Set();
  for (const m of mainSrc.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) {
    handledChannels.add(m[1]);
  }

  assert.ok(invokedChannels.size > 0, 'preload.cjs should expose ipcRenderer.invoke channels');
  for (const channel of invokedChannels) {
    assert.ok(
      handledChannels.has(channel),
      `IPC channel "${channel}" is invoked in preload.cjs but missing ipcMain.handle in electron/main.js`
    );
  }
});

test('every window.electronAPI.<method> referenced in src/ is exposed by preload.cjs', () => {
  const preloadSrc = fs.readFileSync(path.resolve('electron/preload.cjs'), 'utf8');
  const exposedMethods = new Set();
  for (const m of preloadSrc.matchAll(/^\s*([a-zA-Z0-9_]+)\s*:\s*(?:\(|async\s*\(|function)/gm)) {
    exposedMethods.add(m[1]);
  }

  const srcFiles = collectFiles(path.resolve('src'), ['.vue', '.js']);
  const missing = [];
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/window\.electronAPI\??\.([a-zA-Z0-9_]+)/g)) {
      const method = m[1];
      if (!exposedMethods.has(method)) {
        missing.push(`${path.relative(process.cwd(), file)}: ${method}`);
      }
    }
  }

  assert.deepStrictEqual(missing, [], `Missing electronAPI methods in preload.cjs: ${missing.join(', ')}`);
});
