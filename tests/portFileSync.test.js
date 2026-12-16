import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { inspectComposeFile } from '../electron/services/composeParser.js';
import { createBrowserLaunchGate } from '../electron/services/browserLaunchGate.js';
import { commitPortPatches, resolvePortWritebackTargets, syncBackendProxyReferences, withProjectSyncLock } from '../electron/services/portFileSync.js';
import { inspectProjectPorts, trustedPortUpdates, updateProjectPortConfig } from '../electron/services/projectPorts.js';
import { ConfigStore } from '../electron/services/store.js';
import { detectProjectPorts } from '../electron/services/portDetector.js';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'port-writeback-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    put(file, content, mode) {
      const full = path.join(root, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, { mode });
      return full;
    },
    read(file) { return fs.readFileSync(path.join(root, file), 'utf8'); }
  };
}

function transaction(f, fields, linked = false) {
  const store = new ConfigStore(path.join(f.root, 'store.json'));
  store.addProject({ id: 'launcher', projectDir: f.root, launchMode: 'local', ...fields });
  store.addPortfolioItem({ id: 'portfolio', name: 'Fixture', linkedProjectId: 'launcher' });
  const launcher = () => store.getProjects()[0];
  const portfolio = () => store.getPortfolioItems()[0];
  const update = (updates, onPortChange) => updateProjectPortConfig({ load: launcher, updates, onPortChange,
    save: (data, token) => linked ? store.updatePortfolioItem('portfolio', data, token) : store.updateProject('launcher', data, token) });
  return { store, launcher, portfolio, update };
}

function change(context, role, nextPort) {
  const { target, reason } = resolvePortWritebackTargets(context)[role];
  assert.ok(target, reason);
  const result = commitPortPatches(context, [{ ...target, nextPort }], () => true);
  assert.equal(result.success, true, result.error);
  return target;
}

async function checkRealServer(command, cwd, port) {
  const child = spawn('/bin/bash', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      let output = '';
      const timeout = setTimeout(() => reject(new Error(`HTTP child did not come up: ${output}`)), 4000);
      const complete = (error) => { clearTimeout(timeout); error ? reject(error) : resolve(); };
      child.stdout.on('data', chunk => { output += chunk; if (output.includes(`listen:${port}`)) complete(); });
      child.stderr.on('data', chunk => { output += chunk; });
      child.once('error', complete);
      child.once('exit', code => complete(new Error(`HTTP child exited (${code}): ${output}`)));
    });
    const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
    assert.equal(await response.text(), `ledger:${port}`);
  } finally {
    if (child.exitCode == null && child.signalCode == null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
  }
}

test('GuobeiLedger-style command writeback and restore use real HTTP listeners and ignore stale frontend', async t => {
  const f = fixture(t);
  const raw = '#!/bin/bash\nset -e\n# 账本启动\nAPP_PORT="18080"\nif [ -f app.jar ]; then\n  echo "ledger:$APP_PORT"\n  exec node app.cjs --server.port="$APP_PORT"\nfi\n';
  const script = f.put('start-mac.sh', raw, 0o755);
  f.put('start-linux.sh', '#!/bin/bash\nAPP_PORT=19080\nexec java -jar app.jar --server.port="$APP_PORT"\n');
  f.put('app.jar', 'Fixture marker; executed by a Node HTTP test server instead');
  f.put('app.cjs', `const http = require('node:http');
const port = Number(process.argv[2].split('=')[1]);
http.createServer((_, res) => res.end('ledger:' + port)).listen(port, '127.0.0.1', () => console.log('listen:' + port));`);
  const tx = transaction(f, { devCommand: "bash './start-mac.sh'", customFrontendPort: 3034, frontendUrl: 'http://localhost:3034', frontendUrlSource: 'user' }, true);
  const original = inspectProjectPorts(tx.launcher());
  assert.deepEqual(original.projection.rolePresence, { frontend: 'absent', backend: 'present' });
  assert.deepEqual(original.projection.portRolesPresent, { frontend: false, backend: true });
  assert.deepEqual(original.projection.staleInvalidOverrides, { frontend: 3034 });
  assert.deepEqual(original.localPlan.activeRoles, ['backend']);
  assert.deepEqual(original.bindings.map(b => b.port), [18080]);
  assert.equal(original.localPlan.entryPort, 18080);
  assert.equal(original.projection.frontendPort, null);
  assert.equal(original.frontendUrl, 'http://localhost:18080');
  assert.equal(inspectProjectPorts({ ...tx.launcher(), frontendUrl: 'http://localhost:8123/manual' }).frontendUrl, 'http://localhost:8123/manual');
  assert.equal(original.projection.localOverrideSupport.backend, 'file-writeback');
  const target = original.projection.portWriteback.backend.target;
  assert.equal(Buffer.from(raw).subarray(target.startOffset, target.endOffset).toString(), '18080');
  const inode = fs.statSync(script).ino;
  const cleared = await tx.update({ clearStaleOverrides: ['frontend'] });
  assert.equal(cleared.success, true, cleared.error);
  assert.equal(tx.launcher().customFrontendPort, null);
  assert.equal(tx.launcher().frontendPort, null);
  assert.equal(fs.statSync(script).ino, inode);
  const edited = await tx.update({ customBackendPort: 18085 });
  assert.equal(edited.success, true, edited.error);
  assert.deepEqual(edited.syncedFiles, ['start-mac.sh']);
  assert.equal(edited.projection.originBackendPort, 18080);
  assert.equal(edited.projection.detectedBackendPort, 18085);
  assert.notEqual(fs.statSync(script).ino, inode);
  assert.equal(fs.statSync(script).mode & 0o777, 0o755);
  assert.deepEqual(tx.launcher().portWritebackOrigins, tx.portfolio().portWritebackOrigins);
  assert.match(f.read('start-linux.sh'), /19080/);
  await checkRealServer(inspectProjectPorts(tx.launcher()).localPlan.command, f.root, 18085);
  const restored = await tx.update({ customBackendPort: null });
  assert.equal(restored.success, true, restored.error);
  assert.equal(restored.projection.detectedBackendPort, 18080);
  assert.deepEqual(tx.launcher().portWritebackOrigins, {});
  assert.equal(f.read('start-mac.sh'), raw);
  await checkRealServer(inspectProjectPorts(tx.launcher()).localPlan.command, f.root, 18080);
});

for (const [name, command, role, file, before, after, extra] of [
  ['script default', 'bash run.sh', 'backend', 'run.sh', 'exec java -jar app.jar --server.port="${SERVER_PORT:-8080}"\r\n', 'exec java -jar app.jar --server.port="${SERVER_PORT:-8089}"\r\n'],
  ['script assignment default', 'bash dev.sh', 'backend', 'dev.sh', 'PORT=${PORT:-8080}\nexec java -jar a.jar --server.port="$PORT"\n', 'PORT=${PORT:-8089}\nexec java -jar a.jar --server.port="$PORT"\n'],
  ['script CLI literal', './start.sh', 'backend', 'start.sh', '# --server.port=1234\nexec java -jar demo.jar --server.port=8080\n', '# --server.port=1234\nexec java -jar demo.jar --server.port=8089\n'],
  ['Spring properties', 'mvn spring-boot:run', 'backend', 'src/main/resources/application.properties', '  server.port = 8080\r\nspring.mail.port=8080\r\n', '  server.port = 8089\r\nspring.mail.port=8080\r\n'],
  ['Spring YAML', 'java -jar app.jar', 'backend', 'application.yml', 'spring:\n  mail:\n    port: 8080\nserver:\n  port: 8080 # port\n', 'spring:\n  mail:\n    port: 8080\nserver:\n  port: 8089 # port\n'],
  ['Spring selected profile', 'java -jar app.jar --spring.profiles.active=dev', 'backend', 'application-dev.yaml', 'server:\n  port: 8080\n', 'server:\n  port: 8089\n', { 'application-prod.yml': 'server:\n  port: 8081\n' }],
  ['Vite config', 'vite', 'frontend', 'vite.config.ts', 'const example = {server: {port: 8080}};\r\nexport default defineConfig({server: { /* port: 1234 */ port: 8080}});\r\n', 'const example = {server: {port: 8080}};\r\nexport default defineConfig({server: { /* port: 1234 */ port: 8089}});\r\n'],
  ['Nuxt devServer config', 'nuxi dev', 'frontend', 'nuxt.config.ts', 'export default defineNuxtConfig({devServer: {port: 8080}})\n', 'export default defineNuxtConfig({devServer: {port: 8089}})\n'],
  ['explicit Vite config', 'cd frontend && vite --config custom.mjs', 'frontend', 'frontend/custom.mjs', 'export default { server: { port: 8080 } };\n', 'export default { server: { port: 8089 } };\n', { 'frontend/vite.config.ts': 'export default {server:{port:4040}};' }],
  ['npm prefix and selected script', 'npm --prefix frontend run dev', 'frontend', 'frontend/package.json', '{\r\n  "scripts": {"build":"vite --port 8080", "dev":"vite --port 8080"}\r\n}\r\n', '{\r\n  "scripts": {"build":"vite --port 8080", "dev":"vite --port 8089"}\r\n}\r\n'],
  ['JSON escapes in selected npm script', 'npm run dev', 'frontend', 'package.json', JSON.stringify({ scripts: { dev: 'vite --port="8080"' } }), JSON.stringify({ scripts: { dev: 'vite --port="8089"' } })],
  ['package PORT assignment', 'npm start', 'frontend', 'package.json', '{"scripts":{"start":"PORT=8080 react-scripts start"}}', '{"scripts":{"start":"PORT=8089 react-scripts start"}}'],
  ['Angular options', 'ng serve', 'frontend', 'angular.json', '{ "projects": { "demo": { "architect": { "serve": { "options": { "port": 8080 } } } } } }', '{ "projects": { "demo": { "architect": { "serve": { "options": { "port": 8089 } } } } } }'],
  ['Python bind literal', 'python3 app.py', 'backend', 'app.py', 'uvicorn.run(app, port=8080) # comment\n', 'uvicorn.run(app, port=8089) # comment\n'],
  ['Go bind literal', 'go run main.go', 'backend', 'main.go', '  http.ListenAndServe(":8080", mux)\n', '  http.ListenAndServe(":8089", mux)\n'],
  ['Go consumed constant', 'go run main.go', 'backend', 'main.go', 'const addr = ":8080"\nfunc main() {\n http.ListenAndServe(addr, mux)\n}\n', 'const addr = ":8089"\nfunc main() {\n http.ListenAndServe(addr, mux)\n}\n'],
  ['Rocket TOML', 'cargo run', 'backend', 'Rocket.toml', '[default]\nport = 8080 # dev\n', '[default]\nport = 8089 # dev\n']
]) test(`preserves bytes outside the selected token: ${name}`, t => {
  const f = fixture(t);
  f.put(file, before);
  for (const [name, raw] of Object.entries(extra || {})) f.put(name, raw);
  const target = change({ mode: 'local', projectDir: f.root, devCommand: command, processEnv: {} }, role, 8089);
  assert.equal(target.relFile, file);
  assert.equal(f.read(file), after);
  for (const [name, raw] of Object.entries(extra || {})) assert.equal(f.read(name), raw);
});

test('default Vite and Spring projects keep runtime controls without creating files', async t => {
  for (const [port, command, files] of [[5190, 'npm run dev', { 'package.json': '{"scripts":{"dev":"vite"}}' }], [8089, 'java -jar app.jar', { 'app.jar': 'fixture' }]]) {
    const f = fixture(t);
    for (const [file, content] of Object.entries(files)) f.put(file, content);
    const { update, launcher } = transaction(f, { devCommand: command });
    const role = port === 5190 ? 'frontend' : 'backend';
    const before = inspectProjectPorts(launcher());
    assert.equal(before.projection.portWriteback[role].writable, false);
    const updated = await update({ [role === 'frontend' ? 'customFrontendPort' : 'customBackendPort']: port });
    assert.equal(updated.success, true, updated.error);
    assert.deepEqual(updated.syncedFiles, []);
    assert.deepEqual(fs.readdirSync(f.root).sort(), [...Object.keys(files), 'store.json'].sort());
    assert.equal(inspectProjectPorts(launcher()).localPlan.entryPort, port);
  }
});

test('shared dotenv edits aggregate by canonical file while duplicate definitions and shared consumers refuse writes', async t => {
  const f = fixture(t);
  f.put('start.sh', 'source ./.env\nvite --port "$FRONTEND_PORT"\njava -jar app.jar --server.port="$BACKEND_PORT"\n');
  const envFile = f.put('.env', 'export FRONTEND_PORT="8080" # UI\r\nBACKEND_PORT=18080\r\nVITE_API_URL="http://127.0.0.1:18080/api"\r\n');
  const { update } = transaction(f, { devCommand: './start.sh' });
  const changed = await update({ customFrontendPort: 8087, customBackendPort: 18087 });
  assert.equal(changed.success, true, changed.error);
  assert.deepEqual(changed.syncedFiles, ['.env']);
  assert.deepEqual(changed.proxySyncedFiles, ['.env']);
  assert.equal(f.read('.env'), 'export FRONTEND_PORT="8087" # UI\r\nBACKEND_PORT=18087\r\nVITE_API_URL="http://127.0.0.1:18087/api"\r\n');
  const restored = await update({ customFrontendPort: null, customBackendPort: null });
  assert.equal(restored.success, true, restored.error);
  assert.match(f.read('.env'), /:18080\/api/);
  fs.appendFileSync(envFile, 'FRONTEND_PORT=8088\n');
  const context = { mode: 'local', projectDir: f.root, devCommand: './start.sh' };
  assert.equal(resolvePortWritebackTargets(context).frontend.writable, false);
  f.put('start.sh', 'source ./.env\nvite --port "$BACKEND_PORT"\njava -jar app.jar --server.port="$BACKEND_PORT"\n');
  assert.equal(resolvePortWritebackTargets(context).backend.writable, false);
});

test('Compose uses physical override sources, preserves long and short fields, and re-parses the merged combination', async t => {
  const f = fixture(t);
  const composePath = f.put('compose.yml', "services:\r\n  web:\r\n    ports: ['127.0.0.1:${WEB_P:-8080}:80/tcp'] # base\r\n  redis:\r\n    ports: ['6379:6379']\r\n");
  const override = f.put('compose.override.yml', 'services:\n  api:\n    ports:\n      - target: 8080\n        published: "18080" # override\n        protocol: udp\n        host_ip: 127.0.0.1\n');
  const context = { projectDir: f.root, composePath, overrideFile: override, mode: 'docker', processEnv: {} };
  const nodes = inspectComposeFile(composePath, { overrideFile: override, projectEnv: {} }).portSources;
  assert.deepEqual(nodes.map(p => [p.serviceName, p.syntax, p.sourceFile, p.lineRange]),
    [['web', 'short', composePath, [3, 3]], ['redis', 'short', composePath, [5, 5]], ['api', 'long', override, [4, 7]]]);
  const { update, launcher } = transaction(f, { composePath, composeOverride: override, launchMode: 'docker' });
  const edited = await update({ customFrontendPort: 8091, customBackendPort: 18091 });
  assert.equal(edited.success, true, edited.error);
  assert.deepEqual(edited.projection.composePortSupport, { frontend: 'file', backend: 'file' });
  assert.match(f.read('compose.yml'), /127\.0\.0\.1:\$\{WEB_P:-8091\}:80\/tcp'\] # base\r\n/);
  assert.match(f.read('compose.override.yml'), /published: "18091" # override\n        protocol: udp\n        host_ip: 127\.0\.0\.1/);
  assert.deepEqual(inspectProjectPorts(launcher()).projection.hostPorts, [8091, 6379, 18091]);
  assert.equal(resolvePortWritebackTargets({ ...context, overrideFile: '' }).backend.writable, false);
});

test('Compose in-memory validation rejects an incorrect mapping identity before replacing files', t => {
  const f = fixture(t);
  const original = 'services:\n  web:\n    ports: ["8080:80"]\n  api:\n    ports: ["18080:8080"]\n';
  const composePath = f.put('compose.yml', original);
  const context = { projectDir: f.root, composePath, mode: 'docker' };
  const { target } = resolvePortWritebackTargets(context).frontend;
  const result = commitPortPatches(context, [{ ...target, serviceName: 'api', nextPort: 8085 }], assert.fail);
  assert.equal(result.success, false);
  assert.match(result.error, /重解析/);
  assert.equal(f.read('compose.yml'), original);
});

test('Compose dotenv/default/runtime/shadowed states, cross-field reuse and base/override ambiguity', t => {
  const f = fixture(t);
  const base = suffix => f.put('compose.yml', `services:\n  web:\n    ports: ['\${WRITEBACK_WEB${suffix}}:80']\n`);
  const composePath = base('');
  const context = { projectDir: f.root, composePath, mode: 'docker', processEnv: {} };
  assert.equal(resolvePortWritebackTargets(context).frontend.supportKind, 'env');
  assert.equal(resolvePortWritebackTargets(context).frontend.writable, false);
  assert.equal(fs.existsSync(path.join(f.root, '.env')), false);
  const dotenv = f.put('.env', 'WRITEBACK_WEB="8080" # port\n');
  assert.equal(change(context, 'frontend', 8085).kind, 'compose-env');
  assert.equal(f.read('.env'), 'WRITEBACK_WEB="8085" # port\n');
  assert.equal(resolvePortWritebackTargets({ ...context, processEnv: { WRITEBACK_WEB: '7777' } }).frontend.writable, false);
  fs.appendFileSync(dotenv, 'WRITEBACK_WEB=8080\n');
  assert.equal(resolvePortWritebackTargets(context).frontend.writable, false);
  fs.unlinkSync(dotenv);
  for (const extra of ['environment: ["FOO=$WRITEBACK_WEB"]', 'command: ["echo", "$WRITEBACK_WEB"]', 'env_file: ["${WRITEBACK_WEB}.env"]', 'ports: [{published: 8180, target: "${WRITEBACK_WEB}"}]', 'ports: [{published: 8180, target: 80, host_ip: "${WRITEBACK_WEB}"}]']) {
    base(':-8080');
    fs.appendFileSync(composePath, `  api:\n    ${extra}\n`);
    assert.equal(resolvePortWritebackTargets(context).frontend.writable, false, extra);
  }
  base(':-8080');
  const overrideFile = f.put('override.yml', 'services:\n  web:\n    ports: ["8081:80"]\n');
  assert.equal(resolvePortWritebackTargets({ ...context, overrideFile }).frontend.writable, false);
  f.put('compose.yml', 'services:\n  web:\n    ports: ["80"]\n');
  assert.equal(resolvePortWritebackTargets(context).frontend.writable, false);
});

test('proxy synchronization is syntax-sensitive, exact and restricts restoration to tracked nodes', async t => {
  const f = fixture(t);
  f.put('start.sh', 'APP_PORT=18080\njava -jar app.jar --server.port="$APP_PORT"\n');
  f.put('frontend/package.json', '{"scripts":{"dev":"vite"}}');
  f.put('frontend/vite.config.ts', `// target: 'http://localhost:18080'
const example = "target: 'http://localhost:18080'";
export default defineConfig({ server: { proxy: { '/api': { target: 'http://[::1]:18080/api?keep=18080' }, '/spoof': { target: 'http://localhost:18080@attacker.com:18080' }, '/docker': 'http://api:18080' } }, db: { target: 'http://localhost:18080' } });\n`);
  f.put('frontend/nuxt.config.ts', "export default defineNuxtConfig({ routeRules: { '/api/**': { proxy: 'https://127.0.0.1:18080/api/**' } } });\n");
  f.put('frontend/next.config.ts', "const config: NextConfig = { rewrites: async () => [{ source: '/api/:path*', destination: 'http://localhost:18080/:path*' }] }; export default config;\n");
  f.put('frontend/nginx.conf', 'http { proxy_pass http://localhost:18080;\n server { location /api {\n # proxy_pass http://localhost:18080;\n proxy_pass http://localhost:18080/api; } } }\n');
  f.put('frontend/.env.local', "VITE_API_PORT=18080\r\nNEXT_PUBLIC_BACKEND_URL='http://localhost:18080/api' # gateway\r\nMYSQL_PORT=18080\r\nPORT=18080\r\nSERVER_PORT=18080\r\nAPI_URL=http://localhost.example.com:18080\r\n");
  const { update } = transaction(f, { devCommand: './start.sh' });
  const edited = await update({ customBackendPort: 18085 });
  assert.equal(edited.success, true, edited.error);
  assert.deepEqual(edited.proxySyncedFiles.sort(), ['frontend/.env.local', 'frontend/next.config.ts', 'frontend/nginx.conf', 'frontend/nuxt.config.ts', 'frontend/vite.config.ts']);
  assert.match(f.read('frontend/vite.config.ts'), /\[::1\]:18085\/api\?keep=18080/);
  assert.match(f.read('frontend/vite.config.ts'), /localhost:18080@attacker.com:18080/);
  assert.match(f.read('frontend/vite.config.ts'), /db: \{ target: 'http:\/\/localhost:18080'/);
  assert.match(f.read('frontend/nginx.conf'), /# proxy_pass http:\/\/localhost:18080;\n proxy_pass http:\/\/localhost:18085\/api/);
  assert.match(f.read('frontend/.env.local'), /VITE_API_PORT=18085\r\n.*localhost:18085\/api.*\r\nMYSQL_PORT=18080\r\nPORT=18080\r\nSERVER_PORT=18080/);
  f.put('frontend/nuxt.config.ts', f.read('frontend/nuxt.config.ts').replace('18085', '18091'));
  f.put('frontend/.env.development', 'API_URL=http://localhost:18085/new-manual\n');
  const restored = await update({ customBackendPort: null });
  assert.equal(restored.success, true, restored.error);
  assert.match(restored.proxySkippedReason, /手工修改/);
  assert.match(f.read('frontend/nuxt.config.ts'), /:18091/);
  assert.match(f.read('frontend/.env.development'), /:18085/);
  assert.match(f.read('frontend/vite.config.ts'), /\[::1\]:18080/);
  assert.deepEqual(syncBackendProxyReferences({ projectDir: f.root, frontendDir: '..', oldBackendPort: 18080, newBackendPort: 18085 }).patches, []);
});

test('transaction rejects boundary escapes, hardlinks, stale hashes and rolls back port + proxy on Store failure', async t => {
  const f = fixture(t);
  const outside = fixture(t);
  const raw = '#!/bin/bash\nAPP_PORT=18080\nexec java -jar app.jar --server.port="$APP_PORT"\n';
  const outsideFile = outside.put('outside.sh', raw, 0o755);
  const ctx = { mode: 'local', projectDir: f.root, devCommand: './start.sh' };
  const script = path.join(f.root, 'start.sh');
  fs.symlinkSync(outsideFile, script);
  assert.equal(resolvePortWritebackTargets(ctx).backend.writable, false);
  fs.unlinkSync(script);
  fs.linkSync(outsideFile, script);
  assert.equal(resolvePortWritebackTargets(ctx).backend.writable, false);
  fs.unlinkSync(script);
  f.put('start.sh', raw, 0o755);
  const hit = resolvePortWritebackTargets(ctx).backend.target;
  fs.appendFileSync(script, '# concurrent manual edit\n');
  assert.equal(commitPortPatches(ctx, [{ ...hit, nextPort: 18085 }], assert.fail).success, false);
  assert.match(f.read('start.sh'), /concurrent manual edit/);
  assert.equal(outside.read('outside.sh'), raw);
  f.put('start.sh', raw, 0o755);
  f.put('frontend/package.json', '{"scripts":{"dev":"vite"}}');
  const proxy = 'VITE_API_URL=http://localhost:18080/api\r\n';
  f.put('frontend/.env', proxy, 0o640);
  const { store, update, launcher } = transaction(f, { devCommand: './start.sh' });
  const save = store.save;
  store.save = () => { assert.equal(detectProjectPorts(f.root).detectedBackendPort, 18085); throw new Error('forced Store failure'); };
  assert.equal(detectProjectPorts(f.root).detectedBackendPort, 18080);
  const failed = await update({ customBackendPort: 18085 });
  assert.equal(failed.success, false);
  assert.match(failed.error, /forced Store failure/);
  assert.deepEqual(failed.rollbackFailedFiles, []);
  assert.equal(failed.projection.detectedBackendPort, 18080);
  assert.equal(f.read('start.sh'), raw);
  assert.equal(f.read('frontend/.env'), proxy);
  assert.equal(fs.statSync(script).mode & 0o777, 0o755);
  assert.equal(fs.statSync(path.join(f.root, 'frontend/.env')).mode & 0o777, 0o640);
  assert.equal(launcher().customBackendPort, undefined);
  assert.equal(detectProjectPorts(f.root).detectedBackendPort, 18080);
  store.save = save;
  assert.equal((await update({ customBackendPort: 18086 })).success, true);
  assert.equal(detectProjectPorts(f.root).detectedBackendPort, 18086);
});

test('runtime-injected backend ports can restore tracked proxy URLs without inventing a disk port origin', async t => {
  const f = fixture(t);
  f.put('pom.xml', '<artifactId>spring-boot-starter-web</artifactId>');
  f.put('app.jar', 'fixture');
  f.put('frontend/package.json', '{"scripts":{"dev":"vite"}}');
  const env = 'VITE_API_URL=http://localhost:8080/api\n';
  f.put('frontend/.env.local', env);
  const { update, launcher } = transaction(f, { devCommand: 'java -jar app.jar' });
  const result = await update({ customBackendPort: 8085 });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.syncedFiles, []);
  assert.deepEqual(result.proxySyncedFiles, ['frontend/.env.local']);
  assert.equal(launcher().portWritebackOrigins.backend.file, undefined);
  assert.equal(result.projection.originBackendPort, null);
  assert.equal((await update({ customBackendPort: null })).success, true);
  assert.equal(f.read('frontend/.env.local'), env);
});

test('non-critical icon cleanup failure does not undo a successful persisted port write', async t => {
  const f = fixture(t);
  f.put('start.sh', 'exec java -jar app.jar --server.port=8080\n');
  const { store, launcher, update } = transaction(f, { devCommand: './start.sh', customIcon: 'previous-icon' });
  store.cleanupOrphanIcon = () => { throw new Error('forced cleanup failure'); };
  const result = await update({ customBackendPort: 8085, customIcon: '' });
  assert.equal(result.success, true, result.error);
  assert.equal(launcher().customBackendPort, 8085);
  assert.match(f.read('start.sh'), /8085/);
  assert.equal(JSON.parse(f.read('store.json')).projects[0].customBackendPort, 8085);
});

test('rollback reports files that changed outside the process after replacement', t => {
  const f = fixture(t);
  const file = f.put('start.sh', 'exec java -jar app.jar --server.port=8080\n');
  const context = { mode: 'local', projectDir: f.root, devCommand: './start.sh' };
  const { target } = resolvePortWritebackTargets(context).backend;
  const result = commitPortPatches(context, [{ ...target, nextPort: 8087 }], () => {
    fs.appendFileSync(file, '# outside edit\n');
    throw new Error('store failed');
  });
  assert.deepEqual(result.rollbackFailedFiles, ['start.sh']);
  assert.match(f.read('start.sh'), /8087\n# outside edit/);
});

test('trusted origins preserve first baseline, diagnose drift/migration, and allow explicit resolutions', async t => {
  const f = fixture(t);
  const script = port => `APP_PORT=${port}\nexec java -jar app.jar --server.port="$APP_PORT"\n`;
  f.put('start.sh', script(18080));
  const { store, launcher, update } = transaction(f, { devCommand: './start.sh' });
  assert.equal(trustedPortUpdates({ portWritebackOrigins: { backend: { originalPort: 7 } } }).portWritebackOrigins, undefined);
  store.updateProject('launcher', { portWritebackOrigins: { backend: { originalPort: 7 } } });
  assert.equal(launcher().portWritebackOrigins, undefined);
  assert.equal((await update({ customBackendPort: 18085 })).success, true);
  assert.equal((await update({ customBackendPort: 18086 })).success, true);
  assert.equal(launcher().portWritebackOrigins.backend.originalPort, 18080);
  assert.equal(launcher().portWritebackOrigins.backend.lastWrittenPort, 18086);
  f.put('start.sh', script(18090));
  const drift = await update({ customBackendPort: null });
  assert.equal(drift.success, false);
  assert.equal(drift.code, 'WRITEBACK_DRIFT');
  assert.deepEqual(drift.drift, { role: 'backend', file: 'start.sh', originPort: 18080, lastWrittenPort: 18086, currentFilePort: 18090, reason: 'port-changed' });
  assert.equal((await update({ customBackendPort: null, portSyncResolution: 'force-restore' })).success, true);
  assert.equal(f.read('start.sh'), script(18080));
  assert.equal((await update({ customBackendPort: 18086 })).success, true);
  f.put('start.sh', script(18090));
  assert.equal((await update({ customBackendPort: null, portSyncResolution: 'keep-manual' })).success, true);
  assert.equal(f.read('start.sh'), script(18090));
  assert.deepEqual(launcher().portWritebackOrigins, {});
  assert.equal((await update({ customBackendPort: 18095 })).success, true);
  f.put('run.sh', script(18095));
  const migrated = await update({ devCommand: './run.sh', customBackendPort: null });
  assert.equal(migrated.drift.reason, 'context-changed');
  fs.unlinkSync(path.join(f.root, 'start.sh'));
  assert.equal((await update({ customBackendPort: null })).drift.reason, 'target-unavailable');
});

test('retry context validates mode, port and role; canonical lock serializes aliases', async t => {
  const f = fixture(t);
  const script = f.put('start.sh', 'exec java -jar app.jar --server.port=18080\n');
  const { update } = transaction(f, { devCommand: './start.sh' });
  for (const [targetMode, expectedPort] of [['docker', 18080], ['local', 18081]]) {
    const result = await update({ customBackendPort: 18085, portRetryContext: { targetMode, role: 'backend', expectedPort } });
    assert.equal(result.code, 'PORT_RETRY_CONTEXT_MISMATCH');
    assert.match(fs.readFileSync(script, 'utf8'), /18080/);
  }
  assert.equal((await update({ customBackendPort: 18085, portRetryContext: { targetMode: 'local', role: 'backend', expectedPort: 18080 } })).success, true);
  const alias = fixture(t);
  fs.symlinkSync(f.root, path.join(alias.root, 'link'));
  const order = [];
  await Promise.all([withProjectSyncLock(f.root, async () => {
    order.push('first entered');
    await new Promise(r => setTimeout(r, 20));
    order.push('first finished');
  }), withProjectSyncLock(path.join(alias.root, 'link'), () => order.push('second entered'))]);
  assert.deepEqual(order, ['first entered', 'first finished', 'second entered']);
});

test('Compose snapshot is immutable, override-scoped and updates only recreated services', t => {
  const f = fixture(t);
  const composePath = f.put('compose.yml', 'services:\n  web:\n    ports: ["8080:80"]\n  api:\n    ports: ["18080:8080"]\n');
  const main = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  const section = main.slice(main.indexOf('const composeLaunchPorts ='), main.indexOf('function runtimePortFields('));
  const impl = new Function('inspectProjectPorts', `${section}\nreturn {composeLaunchPorts, composePlanSnapshot, composeSnapshotKey, rememberComposePorts, restartComposeOptions};`)(inspectProjectPorts);
  const config = { composePath, projectDir: f.root, launchMode: 'docker' };
  const initial = impl.composePlanSnapshot(config);
  assert.equal(Object.isFrozen(initial.services.api[0]), true);
  assert.equal(impl.restartComposeOptions(config).forceRecreate, true);
  impl.rememberComposePorts(initial);
  assert.equal(impl.restartComposeOptions(config).forceRecreate, false);
  f.put('compose.yml', f.read('compose.yml').replace('8080:80', '8081:80').replace('18080:8080', '18081:8080'));
  const next = impl.composePlanSnapshot(config);
  assert.equal(impl.restartComposeOptions(config).forceRecreate, true);
  f.put('compose.yml', f.read('compose.yml').replace('18081:8080', '18082:8080'));
  impl.rememberComposePorts(next, 'api');
  const stored = impl.composeLaunchPorts.get(impl.composeSnapshotKey(initial));
  assert.equal(stored.services.web[0].host, 8080);
  assert.equal(stored.services.api[0].host, 18081);
  assert.equal(impl.restartComposeOptions(config).forceRecreate, true);
  const overrideFile = f.put('override.yml', 'services: {}\n');
  assert.equal(impl.restartComposeOptions({ ...config, composeOverride: overrideFile }).forceRecreate, true);
});

test('browser gate requires ready, owned healthy entry, current attempt and matching Compose publication', async () => {
  let owned = false;
  let published = false;
  let healthy = true;
  let now = 0;
  let deferred;
  const opened = [];
  const gate = createBrowserLaunchGate({ now: () => now, probe: () => deferred || healthy,
    ownsListener: (_, target) => owned && target.port === 18080,
    publishes: (plan, target) => published && plan.entryService === 'web' && target.port === 18085,
    open: async url => opened.push(url) });
  let token = gate.begin('p');
  for (const [url, ready, expected] of [['http://localhost:18080', false, 18080], ['http://localhost:18080', true, 18080],
    ['http://localhost:3034', true, 18080], ['https://example.com:18080', true, 18080], ['http://user@localhost:18080', true, 18080]]) {
    assert.equal(await gate.openWhenReady('p', token, url, ready, expected), false);
  }
  owned = true;
  healthy = false;
  assert.equal(await gate.openWhenReady('p', token, 'http://localhost:18080', true, 18080), false);
  healthy = true;
  let resolve;
  deferred = new Promise(r => { resolve = r; });
  const stopping = gate.openWhenReady('p', token, 'http://localhost:18080', true, 18080);
  await Promise.resolve();
  gate.cancel('p');
  resolve(true);
  assert.equal(await stopping, false);
  deferred = null;
  token = gate.begin('p', { deadline: 10 });
  now = 11;
  assert.equal(await gate.openWhenReady('p', token, 'http://localhost:18080', true, 18080), false);
  const dockerToken = gate.begin('p', { compose: { entryService: 'web' } });
  assert.equal(await gate.openWhenReady('p', token, 'http://localhost:18085', true, 18085), false);
  assert.equal(await gate.openWhenReady('p', dockerToken, 'http://localhost:18085', true, 18085), false);
  published = true;
  assert.equal(await gate.openWhenReady('p', dockerToken, 'http://localhost:18085', true, 18085), true);
  assert.equal(await gate.openWhenReady('p', dockerToken, 'http://localhost:18085', true, 18085), false);
  assert.equal(opened.length, 1);
  assert.equal(new URL(opened[0]).port, '18085');
});
