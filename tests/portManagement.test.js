import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { detectProjectPorts } from '../electron/services/portDetector.js';
import { detectLocalProject } from '../electron/services/projectDetector.js';
import { inspectComposeFile, normalizePortEntry } from '../electron/services/composeParser.js';
import { scanWorkspaceDirectory } from '../electron/services/portfolioScanner.js';
import { buildComposeLaunchPlan, planLocalLaunch } from '../electron/services/portOverride.js';
import { inspectProjectPorts, trustedPortUpdates } from '../electron/services/projectPorts.js';
import { ConfigStore, PORT_VALIDATION_ERROR, projectPortUrl } from '../electron/services/store.js';
import { devProcessManager } from '../electron/services/devProcessManager.js';
import { checkPortConflict, listAllOccupiedPorts } from '../electron/services/portDiagnostics.js';
import { probeLocalReadiness } from '../electron/services/healthChecker.js';
import {
  autoResolveBatchPortConflicts, collectOccupiedPorts, detectConfiguredPortConflicts,
  extractConflictPort, getEffectiveBindings, suggestAvailablePort
} from '../shared/portConflictPlanner.js';

const exec = promisify(execFile);
const mainSource = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
// Execute the production handlers with test dependencies, without starting Electron.
const mainSection = (start, end) => mainSource.slice(mainSource.indexOf(start), mainSource.indexOf(end));

function localLauncher(probes) {
  const deps = { fs, devProcessManager, projectPortUrl, checkPortConflict, inspectProjectPorts, probeLocalReadiness: (...args) => {
    probes.push(args[0]);
    return probeLocalReadiness(...args);
  }, detectLocalProject, extractConflictPort, inspectProjectCompose: () => null,
  store: { getSettings: () => ({ autoLaunchBrowser: false }) }, getProjectDir: (p) => p.projectDir,
  mainWindow: null, isQuitting: false, canceledStarts: new Set(), stopComposeIfRunning: async () => {},
  checkStart() {}, pushProjectLogChunk() {}, sendStartProgress() {}, updateTrayMenu() {} };
  return new Function(...Object.keys(deps), `
    ${mainSection('  function localEndpoint(', '  startFromTray =')}
    ${mainSection('  async function launchProject(', '  async function stopLauncherProject(')}
    return launchProject;
  `)(...Object.values(deps));
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-ports-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, value) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  return { root, put };
}

function listen(port = 0, server = net.createServer()) {
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)));
}
const close = (server) => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));

for (const [name, backend, expected] of [
  ['Spring Boot', { 'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>', 'src/main/resources/application.yml': 'server:\n  port: ${SERVER_PORT:8088}' }, 8088],
  ['FastAPI', { 'requirements.txt': 'fastapi\n', 'main.py': 'uvicorn.run(app, host="0.0.0.0", port=8123)' }, 8123],
  ['Express', { 'package.json': { dependencies: { express: '5' }, scripts: { dev: 'node server.js' } }, '.env': 'PORT=3011\n' }, 3011],
  ['Go', { 'go.mod': 'module example.test/app', 'config.yml': 'server:\n  port: 8212' }, 8212]
]) {
  test(`detects full stack Vite + ${name} without stopping after the first application`, (t) => {
    const { root, put } = fixture(t);
    put('frontend/package.json', { scripts: { dev: 'vite' }, devDependencies: { vite: '5' } });
    put('frontend/vite.config.ts', 'export default { preview: { port: 9000 }, server: { hmr: { port: 8890 }, port: Number(env.VITE_PORT) || 5174 } };');
    for (const [file, value] of Object.entries(backend)) put(`backend/${file}`, value);
    put('frontend/.env.local', 'VITE_PORT=5191');
    put('.env', 'PORT=5001');
    const result = detectLocalProject(root);
    assert.equal(result.frontendPort, 5191);
    assert.equal(result.backendPort, expected);
    assert.equal(result.frontendDir, 'frontend');
    assert.equal(result.backendDir, 'backend');
    assert.equal(result.portSources.frontend, 'frontend/vite.config.ts');
    assert.equal(result.portEnvKeys.frontend, 'VITE_PORT');
    assert.equal(result.portConfidence.backend, 'explicit');
    if (name === 'Spring Boot') assert.equal(result.portEnvKeys.backend, 'SERVER_PORT');
  });
}

test('backend-only projects have a backend port and browser URL, never a synthesized frontend', (t) => {
  const { root, put } = fixture(t);
  const entry = put('api/package.json', { scripts: { dev: 'node index.js' }, dependencies: { express: '5' } });
  const dir = path.dirname(entry);
  const info = detectLocalProject(dir);
  assert.equal(info.frontendPort, null);
  assert.equal(info.detectedBackendPort, 3000);
  assert.equal(info.defaultUrl, 'http://localhost:3000');
  const [candidate] = scanWorkspaceDirectory(root).candidates;
  assert.equal(candidate.frontendPort, null);
  assert.equal(candidate.backendPort, 3000);
  assert.equal(candidate.portConfidence.backend, 'default');
  assert.equal(candidate.localOverrideSupport.backend, 'env-only');
});

test('local config precedence, Spring profiles, and mtime cache invalidation', (t) => {
  const { root, put } = fixture(t);
  put('apps/web/package.json', { scripts: { dev: 'nuxt dev' }, dependencies: { nuxt: '3' } });
  put('apps/web/.env', 'FRONTEND_PORT=3030\n');
  put('apps/web/.env.development', 'FRONTEND_PORT=3031\n');
  put('apps/web/.env.local', 'WEB_PORT=3032\n');
  put('backend/pom.xml', '<artifactId>spring-boot-starter-web</artifactId>');
  put('backend/src/main/resources/application.properties', 'server.port=8111');
  put('backend/src/main/resources/application-dev.yml', 'server:\n  port: 8112');
  let info = detectProjectPorts(root);
  assert.equal(info.detectedFrontendPort, 3032);
  assert.equal(info.detectedBackendPort, 8111);
  put('backend/.env', 'SPRING_PROFILES_ACTIVE=dev\n');
  put('apps/web/package.json', { scripts: { dev: 'nuxt dev -p=3040' } });
  info = detectProjectPorts(root);
  assert.equal(info.detectedFrontendPort, 3040);
  assert.equal(info.detectedBackendPort, 8112);
  assert.match(info.portSources.backend, /application-dev\.yml/);
});

test('start-mac.sh is a launcher and detects the Java backend port without selecting maintenance scripts', (t) => {
  const { put } = fixture(t);
  const root = path.dirname(put('ledger/start-mac.sh', '#!/bin/bash\nAPP_PORT="18080"\nMYSQL_PORT="13306"\nexec java -jar app/ledger.jar --server.port="$APP_PORT"\n'));
  put('ledger/app/ledger.jar', '');
  put('ledger/.env', 'APP_PORT=7777\n');
  put('ledger/stop-mac.sh', 'java -jar app/ledger.jar --server.port=9999\n');
  put('ledger/deploy-启动.command', 'java -jar app/ledger.jar --server.port=9001\n');
  const result = detectLocalProject(root);
  assert.equal(result.devCommand, "bash './start-mac.sh'");
  assert.deepEqual(result.detectedScripts.map(({ name }) => name), ['start-mac.sh']);
  assert.equal(result.detectedBackendPort, 18080);
  assert.equal(result.detectedFrontendPort, null);
  assert.equal(result.portEnvKeys.backend, 'APP_PORT');
  assert.equal(result.portSources.backend, 'start-mac.sh');
  assert.equal(result.defaultUrl, 'http://localhost:18080');
  const plan = planLocalLaunch({ ...result, customBackendPort: 18081 });
  assert.equal(plan.localOverrideSupport.backend, 'unsupported', 'the literal assignment inside the script wins over injected env');
  assert.equal(plan.entryPort, 18080);
});

test('startup script priority is shared; exact names beat platform fallbacks and stop scripts are not launchers', (t) => {
  const { put } = fixture(t);
  const root = path.dirname(put('platform/launch-linux.command', 'exec java -jar app.jar --server.port=18083\n'));
  const stopped = path.dirname(put('stopped/stop-mac.sh', 'java -jar app.jar --server.port=18084\n'));
  assert.equal(detectLocalProject(root).devCommand, "bash './launch-linux.command'");
  assert.equal(detectProjectPorts(root).detectedBackendPort, 18083);
  put('platform/start.sh', 'java -jar app.jar --server.port=18085\n');
  assert.equal(detectLocalProject(root).devCommand, 'bash "./start.sh"');
  assert.equal(detectProjectPorts(root).detectedBackendPort, 18085);
  assert.equal(detectLocalProject(stopped).devCommand, '');
  assert.equal(detectProjectPorts(stopped).detectedBackendPort, null);
});

for (const [name, script, env, role, expected] of [
  ['bare Shell reference', 'APP_PORT=18082\njava -jar demo.jar --server.port=$APP_PORT', '', 'backend', 18082],
  ['braced env reference', 'exec python3 app.py --port="${PORT}"', 'PORT=18100', 'backend', 18100],
  ['short option', 'WEB_PORT=5174\nnode web.js -p "$WEB_PORT"', '', 'frontend', 5174],
  ['Python assignment fallback', 'export SERVER_PORT="8111" # application\npython3 main.py', '', 'backend', 8111],
  ['Node assignment fallback', 'FRONTEND_PORT=3005\nnode web.js', '', 'frontend', 3005],
  ['database reference ignored', 'MYSQL_PORT=13306\njava -jar demo.jar --server.port=$MYSQL_PORT', 'MYSQL_PORT=13309', 'backend', null],
  ['comments and quoted text ignored', 'echo "skip; java --server.port=9001" # ; java --server.port=9002\nexec java -jar app.jar --server.port=8122', '', 'backend', 8122]
]) {
  test(`startup port detection: ${name}`, (t) => {
    const { put, root } = fixture(t);
    put('start-mac.sh', script);
    put('.env', env);
    const result = detectLocalProject(root);
    const field = role === 'backend' ? 'detectedBackendPort' : 'detectedFrontendPort';
    assert.equal(result[field], expected);
    if (expected) assert.equal(result.portSources[role], 'start-mac.sh');
    if (role === 'frontend') assert.equal(result.detectedBackendPort, null);
  });
}

test('local detector covers Astro, Angular, Rust and startup scripts; rejects oversized and escaping files', (t) => {
  const { root, put } = fixture(t);
  put('astro/astro.config.ts', 'export default { server: { port: 4322 } }');
  put('angular/angular.json', { projects: { ui: { architect: { serve: { options: { port: 4222 } } } } } });
  put('rust/Cargo.toml', '[package]\nname="rust"');
  put('rust/Rocket.toml', '[default]\nport = 8211\n');
  put('startup/start.sh', '#!/bin/sh\nuvicorn main:app --port 8456\n');
  assert.equal(detectProjectPorts(path.join(root, 'astro')).detectedFrontendPort, 4322);
  assert.equal(detectProjectPorts(path.join(root, 'angular')).detectedFrontendPort, 4222);
  assert.equal(detectProjectPorts(path.join(root, 'rust')).detectedBackendPort, 8211);
  assert.equal(detectProjectPorts(path.join(root, 'startup')).detectedBackendPort, 8456);
  const outside = put('outside/vite.config.ts', 'export default { server: { port: 5555 } };');
  put('safe/package.json', { scripts: { dev: 'vite' } });
  put('safe/.env', 'FRONTEND_PORT=5588\n' + ' '.repeat(65536));
  fs.symlinkSync(outside, path.join(root, 'safe/vite.config.ts'));
  assert.equal(detectProjectPorts(path.join(root, 'safe')).detectedFrontendPort, 5173);
  const plainJava = put('java/pom.xml', '<artifactId>some-library</artifactId>');
  assert.equal(detectProjectPorts(path.dirname(plainJava)).detectedBackendPort, null);
});

const composeFixture = `services:
  web:
    ports: ['127.0.0.1:\${WEB_HOST:-5173}:80', '9999']
  api:
    ports:
      - target: 8000
        published: '\${API_HOST}'
        protocol: udp
  postgres:
    image: postgres:16
    ports: ['5432:5432']
`;

test('Compose records raw mappings, placeholders, unresolved and dynamic ports before interpolation', (t) => {
  const { put } = fixture(t);
  const base = put('compose.yml', composeFixture);
  const info = inspectComposeFile(base);
  assert.deepEqual(info.hostPorts, [5173, 5432]);
  assert.deepEqual(info.composePortEnvVars, { frontend: 'WEB_HOST', backend: 'API_HOST' });
  assert.deepEqual(info.composePortSupport, { frontend: 'env', backend: 'env' });
  assert.deepEqual(info.parsedServices[0].ports[0], {
    host: 5173, container: 80, protocol: 'tcp', hostIp: '127.0.0.1', raw: '127.0.0.1:${WEB_HOST:-5173}:80',
    envVar: 'WEB_HOST', isDynamic: false, unresolved: false
  });
  assert.deepEqual(normalizePortEntry(8080), { host: null, container: 8080, protocol: 'tcp', hostIp: '', raw: '8080', envVar: '', isDynamic: true, unresolved: false });
  assert.equal(info.parsedServices[1].ports[0].unresolved, true);
  assert.equal(info.parsedServices[1].ports[0].protocol, 'udp');
  assert.equal(info.parsedServices[2].role, 'middleware');
  assert.deepEqual(normalizePortEntry('[::1]:4500:80').hostIp, '[::1]');
});

test('Compose merges overrides per service, deduplicates mappings and rejects out-of-directory files', (t) => {
  const { root, put } = fixture(t);
  const base = put('compose.yml', composeFixture);
  put('dev.yml', `services:\n  web:\n    ports: ['127.0.0.1:\${WEB_HOST:-5173}:80', '8181:81']\n    environment: [FEATURE=on]\n`);
  const plain = inspectComposeFile(base);
  const one = inspectComposeFile(base, { overrideFile: 'dev.yml' });
  assert.strictEqual(inspectComposeFile(base), plain);
  assert.strictEqual(inspectComposeFile(base, { overrideFile: 'dev.yml' }), one);
  assert.deepEqual(one.hostPorts, [5173, 8181, 5432]);
  assert.ok(one.parsedServices[0].environment.includes('FEATURE=on'));
  put('dev.yml', 'services:\n  web:\n    ports: [\'8183:81\']');
  assert.deepEqual(inspectComposeFile(base, { overrideFile: 'dev.yml' }).hostPorts, [5173, 8183, 5432]);
  const external = put('outside/no.yml', 'services:\n  api:\n    ports: [\'8111:81\']');
  fs.symlinkSync(external, path.join(root, 'escape.yml'));
  assert.strictEqual(inspectComposeFile(base, { overrideFile: 'escape.yml' }), plain);
});

test('Compose ignores unrelated YAML numbers; pure API gets only a backend port and shared/target variables are fixed', (t) => {
  const { put } = fixture(t);
  const api = put('api.yml', `services:\n  api:\n    ports: ['8080:8080']\n  postgres:\n    image: postgres:16\n    ports: ['5432:5432']\n`);
  const result = inspectComposeFile(api);
  assert.equal(result.frontendPort, null);
  assert.equal(result.backendPort, 8080);
  assert.equal(result.defaultUrl, 'http://localhost:8080');
  assert.equal(result.composePortSupport.backend, 'fixed');
  const shared = put('shared.yml', `services:\n  web:\n    ports: ['\${P:-8044}:80']\n  api:\n    ports: ['\${P:-8044}:\${B:-81}']\n  gateway:\n    ports: ['\${B:-8045}:82']\n`);
  assert.deepEqual(inspectComposeFile(shared).composePortSupport, { frontend: 'fixed', backend: 'fixed' });
  const target = put('target.yml', `services:\n  api:\n    ports: ['\${PORT_X:-8044}:\${PORT_X:-81}']\n`);
  assert.equal(inspectComposeFile(target).composePortSupport.backend, 'fixed');
  const unrelated = put('none.yml', 'services:\n  api:\n    command: [12345]\n    expose: [23456]\n');
  assert.deepEqual(inspectComposeFile(unrelated).hostPorts, []);
});

test('Compose shorthand references block port overrides on reuse, but escaped dollars are literal', (t) => {
  const { put } = fixture(t);
  put('.env', 'WEB_PORT=8080\n');
  const web = 'services:\n  web:\n    ports: [\'${WEB_PORT:-8080}:80\']\n';
  for (const [i, mapping] of ["    ports: ['9000:$WEB_PORT']", "    ports: ['$WEB_PORT:8081']",
    "    ports: [{published: 9000, target: 81, host_ip: '$WEB_PORT'}]"].entries()) {
    const file = put(`reused-${i}.yml`, `${web}  api:\n${mapping}\n`);
    assert.equal(inspectComposeFile(file).composePortSupport.frontend, 'fixed', mapping);
  }
  const single = put('single.yml', "services:\n  web:\n    ports: ['$WEB_PORT:80']\n");
  assert.equal(inspectComposeFile(single).composePortSupport.frontend, 'env');
  assert.equal(inspectComposeFile(single).composePortEnvVars.frontend, 'WEB_PORT');
  assert.equal(inspectComposeFile(single).frontendPort, 8080);
  assert.equal(normalizePortEntry('$WEB_PORT:80').unresolved, true);
  const long = normalizePortEntry({ published: '$WEB_PORT', target: '$TARGET', host_ip: '$HOST_IP' }, { WEB_PORT: '8080' });
  assert.equal(long.host, 8080);
  assert.equal(long.container, null);
  assert.equal(long.unresolved, true);
  assert.equal(normalizePortEntry('$HOST_IP:8080:80').unresolved, true);
  const escaped = put('escaped.yml', `${web}  api:\n    ports: ['$$WEB_PORT:81']\n`);
  assert.equal(inspectComposeFile(escaped).composePortSupport.frontend, 'env');
  assert.equal(normalizePortEntry('$$WEB_PORT:80', { WEB_PORT: '8080' }).envVar, '');
  assert.equal(normalizePortEntry('$${WEB_PORT}:80').unresolved, false);
  assert.equal(normalizePortEntry('$$WEB_PORT:8080:80').hostIp, '$WEB_PORT');
});

test('Compose does not assign a role to unknown applications or allow CLI control variables as port overrides', (t) => {
  const { put } = fixture(t);
  const unknown = put('unknown.yml', "services:\n  app:\n    ports: ['8300:8000']\n");
  const result = inspectComposeFile(unknown);
  assert.equal(result.frontendPort, null);
  assert.equal(result.backendPort, null);
  assert.equal(result.defaultUrl, 'http://localhost:8300');
  const controlled = put('controlled.yml', "services:\n  api:\n    ports: ['${COMPOSE_PROJECT_NAME:-8301}:8000']\n");
  assert.equal(inspectComposeFile(controlled).composePortSupport.backend, 'fixed');
});

test('Compose plans replace old host ports, retain middleware and skip unsupported overrides', (t) => {
  const { put } = fixture(t);
  const composePath = put('compose.yml', composeFixture);
  const info = inspectComposeFile(composePath);
  const item = { composePath, launchMode: 'docker-watch', customFrontendPort: 5199, customBackendPort: 8180 };
  const plan = buildComposeLaunchPlan(item, info);
  assert.deepEqual(plan.env, { WEB_HOST: '5199', API_HOST: '8180' });
  assert.deepEqual(plan.effectivePorts, { frontendPort: 5199, backendPort: 8180, hostPorts: [5199, 8180, 5432] });
  assert.deepEqual(getEffectiveBindings({ ...item, ...info }).map((b) => b.port), [5199, 8180, 5432]);
  const fixed = put('fixed.yml', `services:\n  web:\n    ports: ['5173:80']\n`);
  const fixedPlan = buildComposeLaunchPlan({ ...item, composePath: fixed }, inspectComposeFile(fixed));
  assert.deepEqual(fixedPlan.env, {});
  assert.deepEqual(fixedPlan.effectivePorts.hostPorts, [5173]);
});

test('Compose start, both rebuilds, restart, service and volume commands receive the same env and override', async (t) => {
  const { root, put } = fixture(t);
  const composePath = put('compose.yml', composeFixture);
  const overrideFile = put('dev.yml', 'services: {}');
  put('docker', '#!/bin/sh\n[ -n "$PATH" ] || exit 4\nprintf \'%s\\n\' "$WEB_HOST|$API_HOST|$*" >> "$COMPOSE_TEST_LOG"\n');
  fs.chmodSync(path.join(root, 'docker'), 0o755);
  const log = path.join(root, 'calls');
  const orb = new URL('../electron/services/orbManager.js', import.meta.url).href;
  const url = new URL('../electron/services/portOverride.js', import.meta.url).href;
  const parser = new URL('../electron/services/composeParser.js', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import * as orb from ${JSON.stringify(orb)};
    import { buildComposeLaunchPlan } from ${JSON.stringify(url)};
    import { inspectComposeFile } from ${JSON.stringify(parser)};
    const [composePath, override, bin, log] = process.argv.slice(1);
    const item = { composePath, composeOverride: override, customFrontendPort: 5199, customBackendPort: 8180 };
    const plan = buildComposeLaunchPlan(item, inspectComposeFile(composePath, { overrideFile: override }));
    const options = { overrideFile: plan.overrideFile, extraEnv: { ...plan.env, PATH: bin, COMPOSE_TEST_LOG: log } };
    await orb.startProject(composePath, options);
    await orb.rebuildProject(composePath, options);
    await orb.rebuildProjectStream(composePath, options);
    await orb.restartProject(composePath, options);
    await orb.startService(composePath, 'web', options);
    await orb.restartService(composePath, 'api', options);
    await orb.resetProjectVolumes(composePath, options);
    const command = orb.buildComposeWatchCommand(composePath, plan.overrideFile);
    assert.match(command, /'up' '--watch'$/);
    assert.ok(command.includes(plan.overrideFile));
    (await import('node:child_process')).execSync(command, { env: { ...process.env, ...options.extraEnv } });
  `;
  await exec(process.execPath, ['--input-type=module', '-e', script, composePath, overrideFile, root, log], { env: { ...process.env, CI: '1' } });
  const prefix = `5199|8180|compose -f ${composePath} -f ${fs.realpathSync(overrideFile)} `;
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), [
    'up -d', 'up -d --build', 'up -d --build', 'up -d --force-recreate', 'up -d web',
    'up -d --force-recreate api', 'down -v', 'up -d', 'up --watch'
  ].map((args) => prefix + args));
});

test('Compose restart recreates default mappings after clearing an override in a fresh session', async (t) => {
  const { put } = fixture(t);
  const composePath = put('compose.yml', "services:\n  web:\n    ports: ['${WEB_PORT_TEST:-8080}:80']\n");
  const main = mainSection('const composeLaunchPorts =', 'function runtimePortFields(');
  const orb = new URL('../electron/services/orbManager.js', import.meta.url).href;
  const ports = new URL('../electron/services/projectPorts.js', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { promisify } from 'node:util';
    import { inspectProjectPorts } from ${JSON.stringify(ports)};
    const calls = [];
    cp.execFile = () => { throw new Error('expected promisified execFile'); };
    cp.execFile[promisify.custom] = async (bin, args) => {
      calls.push([bin, args]);
      return { stdout: '', stderr: '' };
    };
    syncBuiltinESMExports();
    const { restartProject, restartService } = await import(${JSON.stringify(orb)});
    ${main}
    const composePath = process.argv[1];
    const project = { composePath, customFrontendPort: 8180 };
    assert.deepEqual(restartComposeOptions(project).extraEnv, { WEB_PORT_TEST: '8180' });
    project.customFrontendPort = null;
    assert.equal(composeLaunchPorts.size, 0);
    const options = restartComposeOptions(project);
    assert.deepEqual(options.extraEnv, {});
    assert.equal(options.forceRecreate, true);
    await restartProject(composePath, options);
    rememberComposePorts(project);
    assert.equal(restartComposeOptions(project).forceRecreate, false);
    composeLaunchPorts.clear();
    const res = await restartService(composePath, 'web', true, restartComposeOptions(project));
    rememberComposePorts(project, res.service);
    assert.equal(restartComposeOptions(project).forceRecreate, false);
    assert.deepEqual(calls, [
      ['docker', ['compose', '-f', composePath, 'up', '-d', '--force-recreate']],
      ['docker', ['compose', '-f', composePath, 'up', '-d', '--force-recreate', 'web']]
    ]);
  `;
  await exec(process.execPath, ['--input-type=module', '-e', script, composePath], { env: { ...process.env, CI: '1' } });
});

test('local launch rewrites Vite flags, preserves npm separator and uses only the active role', (t) => {
  const { root, put } = fixture(t);
  put('frontend/package.json', { scripts: { dev: 'vite --port=5173' } });
  const project = { projectDir: root, customFrontendPort: 5182, customBackendPort: 8182 };
  const detected = { frontendDir: 'frontend', backendDir: 'backend', detectedFrontendPort: 5173, detectedBackendPort: 8000,
    portEnvKeys: { frontend: 'MY_VITE_PORT', backend: 'MY_API_PORT' } };
  const direct = planLocalLaunch({ ...project, devCommand: 'vite -p=5173 --strictPort=false --host 0.0.0.0' }, detected);
  assert.equal(direct.command, 'vite --host 0.0.0.0 --port 5182 --strictPort');
  const npm = planLocalLaunch({ ...project, devCommand: 'cd frontend && npm run dev -- --host 0.0.0.0 -p 5174' }, detected);
  assert.equal(npm.command, 'cd frontend && npm run dev -- --host 0.0.0.0 --port 5182 --strictPort');
  assert.deepEqual(npm.activeRoles, ['frontend']);
  assert.deepEqual(npm.bindings.map(({ port, role }) => [role, port]), [['frontend', 5182]]);
  assert.equal(npm.env.MY_VITE_PORT, '5182');
  assert.equal(npm.env.PORT, '5182');
  assert.equal(npm.env.MY_API_PORT, undefined);
  assert.deepEqual(npm.launchPorts, { frontendPort: 5182, backendPort: null });
});

test('local backend overrides preserve Django host, replace Flask/Uvicorn flags and never consume frontend custom port', () => {
  for (const [command, expected] of [
    ['python3 manage.py runserver 0.0.0.0:8000 --noreload', 'python3 manage.py runserver 0.0.0.0:8211 --noreload'],
    ['python3 manage.py runserver --noreload', 'python3 manage.py runserver 8211 --noreload'],
    ['uvicorn main:app --port=8000 --reload', 'uvicorn main:app --reload --port 8211'],
    ['flask run -p 5000', 'flask run --port 8211']
  ]) {
    const plan = planLocalLaunch({ devCommand: command, customFrontendPort: 5500, customBackendPort: 8211 });
    assert.equal(plan.command, expected);
    assert.deepEqual(plan.activeRoles, ['backend']);
    assert.equal(plan.env.PORT, '8211');
    assert.equal(plan.env.VITE_PORT, undefined);
  }
  const spring = planLocalLaunch({ devCommand: './mvnw spring-boot:run', customBackendPort: 8222 });
  assert.equal(spring.env.SERVER_PORT, '8222');
  assert.equal(spring.overrideSupport, 'env-only');
  assert.equal(spring.launchPorts.backendPort, 8222);
});

test('direct Java launch rewrites the Spring CLI port and keeps the command, bindings and entry in sync', () => {
  for (const [devCommand, command] of [
    ['java -jar app.jar --server.port=8080', 'java -jar app.jar --server.port=8081'],
    ['java -Xmx512m -jar "my app.jar" --server.port 8080 --spring.profiles.active=dev',
      'java -Xmx512m -jar "my app.jar" --server.port=8081 --spring.profiles.active=dev'],
    ['cd backend && exec "/opt/java/bin/java" -jar app.jar --server.port="8080"',
      'cd backend && exec "/opt/java/bin/java" -jar app.jar --server.port=8081'],
    ['java -cp classes com.example.Main --server.port=8080', 'java -cp classes com.example.Main --server.port=8081'],
    ['java -jar app.jar --spring.profiles.active=dev', 'java -jar app.jar --spring.profiles.active=dev --server.port=8081']
  ]) {
    const detected = { detectedBackendPort: 8080 };
    const original = planLocalLaunch({ devCommand }, detected);
    assert.equal(original.command, devCommand);
    assert.equal(original.entryPort, 8080);
    const plan = planLocalLaunch({ devCommand, customBackendPort: 8081 }, detected);
    assert.equal(plan.command, command);
    assert.equal(plan.localOverrideSupport.backend, 'cli+env');
    assert.equal(plan.env.SERVER_PORT, '8081');
    assert.equal(plan.envPortOverride, false);
    assert.deepEqual(plan.bindings, [{ port: 8081, role: 'backend', source: 'local', overridable: true }]);
    assert.equal(plan.launchPorts.backendPort, 8081);
    assert.equal(plan.entryPort, 8081);
  }
});

test('unsafe Spring CLI commands are left unchanged and preflight uses the real backend port', (t) => {
  const { root, put } = fixture(t);
  put('package.json', { scripts: { start: 'java -jar app.jar --server.port=8080' } });
  for (const devCommand of [
    'java -jar app.jar --server.port=8080 && echo done',
    'java -jar "$APP_JAR" --server.port=8080',
    'java -jar app.jar --server.port 8080 > app.log',
    './mvnw spring-boot:run -Dspring-boot.run.arguments="--server.port=8080"',
    './gradlew bootRun --args="--server.port 8080"',
    'npm start'
  ]) {
    const plan = planLocalLaunch({ projectDir: root, devCommand, customBackendPort: 8081 }, { detectedBackendPort: 8079 });
    assert.equal(plan.command, devCommand);
    assert.equal(plan.overrideSupport, 'unsupported');
    assert.equal(plan.localOverrideSupport.backend, 'unsupported');
    assert.deepEqual(plan.env, {});
    assert.equal(plan.envPortOverride, false);
    assert.deepEqual(plan.bindings, [{ port: 8080, role: 'backend', source: 'local', overridable: false }]);
    assert.equal(plan.configuredPorts.backendPort, 8080);
    assert.equal(plan.launchPorts.backendPort, 8080);
    assert.equal(plan.entryPort, 8080);
  }
  const combined = planLocalLaunch({ devCommand: 'vite --port=5173 & java -jar app.jar --server.port=8080',
    customFrontendPort: 5174, customBackendPort: 8081 }, { detectedFrontendPort: 5173 });
  assert.equal(combined.localOverrideSupport.backend, 'unsupported');
  assert.equal(combined.env.SERVER_PORT, undefined);
  assert.equal(combined.launchPorts.backendPort, 8080);
  assert.deepEqual(combined.bindings.map(({ port }) => port), [5174, 8080]);
});

test('composite and package scripts get env-only treatment, without shared PORT or cross-role injection', (t) => {
  const { root, put } = fixture(t);
  put('package.json', { scripts: { dev: 'concurrently "vite" "uvicorn main:app"' } });
  const detected = { frontendDir: 'web', backendDir: 'api', detectedFrontendPort: 5173, detectedBackendPort: 8000,
    portEnvKeys: { frontend: 'PORT', backend: 'VITE_PORT' } };
  for (const devCommand of ['vite --port 5173 ; uvicorn main:app', 'npm run dev', 'bash ./start.sh']) {
    const plan = planLocalLaunch({ projectDir: root, devCommand, customFrontendPort: 5200, customBackendPort: 8200 }, detected);
    assert.equal(plan.command, devCommand);
    assert.equal(plan.overrideSupport, 'env-only');
    assert.deepEqual(plan.activeRoles, ['frontend', 'backend']);
    assert.equal(plan.env.FRONTEND_PORT, '5200');
    assert.equal(plan.env.SERVER_PORT, '8200');
    assert.equal(plan.env.VITE_PORT, '5200');
    assert.equal(plan.env.PORT, undefined);
    assert.deepEqual(plan.launchPorts, { frontendPort: null, backendPort: null });
    assert.deepEqual(plan.bindings.map(({ port }) => port), [5200, 8200]);
    const partial = planLocalLaunch({ projectDir: root, devCommand, customBackendPort: 8200 }, detected);
    assert.deepEqual(partial.bindings.map(({ role, port }) => [role, port]), [['frontend', 5173], ['backend', 8200]]);
    assert.deepEqual(partial.launchPorts, { frontendPort: 5173, backendPort: null });
    const frontendOnly = planLocalLaunch({ projectDir: root, devCommand, customFrontendPort: 5200 }, detected);
    assert.deepEqual(frontendOnly.bindings.map(({ role, port }) => [role, port]), [['frontend', 5200], ['backend', 8000]]);
    assert.deepEqual(frontendOnly.launchPorts, { frontendPort: null, backendPort: 8000 });
  }
});

for (const composite of [false, true]) {
  test(`real npm start passes main-process port preflight and HTTP readiness (${composite ? 'composite discovery' : 'env-only PORT override'})`, { timeout: 15000 }, async (t) => {
    const { root, put } = fixture(t);
    const reserved = await listen(0, http.createServer((_, res) => res.end('unrelated listener')));
    t.after(() => close(reserved));
    const oldPort = reserved.address().port;
    const target = await listen();
    const customPort = target.address().port;
    const frontendTarget = composite ? await listen() : null;
    const customFrontendPort = frontendTarget?.address().port;
    if (frontendTarget) await close(frontendTarget);
    await close(target);
    put('package.json', { dependencies: { express: '5' }, scripts: { start: composite ? 'node server.cjs && cd frontend && npm run dev' : 'node server.cjs' } });
    put('.env', `PORT=${oldPort}\n`);
    if (composite) put('frontend/package.json', { devDependencies: { vite: '5' }, scripts: { dev: 'vite' } });
    put('server.cjs', `
      const http = require('node:http');
      ${composite ? `console.log('Unrelated URL: http://127.0.0.1:${oldPort}');` : ''}
      const server = http.createServer((_, res) => res.end('started by npm'));
      setTimeout(() => server.listen(${composite ? '0' : `Number(process.env.PORT) || ${oldPort}`}, '127.0.0.1', () => {
        ${composite ? "console.log('Listening on http://127.0.0.1:' + server.address().port);" : ''}
      }), 600);
    `);
    const id = `real-npm-start-${composite}`;
    t.after(() => devProcessManager.stop(id));
    const project = { id, projectDir: root, devCommand: 'npm start', frontendUrl: `http://127.0.0.1:${oldPort}/health`,
      customBackendPort: customPort, customFrontendPort };
    const probes = [];
    const launchProject = localLauncher(probes);
    const detected = detectLocalProject(root);
    assert.equal(detected.detectedBackendPort, oldPort);
    const plan = planLocalLaunch(project, detected);
    assert.deepEqual(plan.activeRoles, composite ? ['frontend', 'backend'] : ['backend']);
    assert.deepEqual(plan.bindings.map(({ port }) => port), composite ? [customFrontendPort, customPort] : [customPort]);
    assert.equal(plan.launchPorts.backendPort, composite ? null : customPort);
    if (!composite) assert.equal(plan.env.PORT, String(customPort));
    assert.equal((await checkPortConflict(oldPort, '127.0.0.1')).occupied, true);
    assert.equal((await checkPortConflict(customPort, '127.0.0.1')).occupied, false);
    const result = await launchProject({ id }, { ...project, readyTimeoutMs: 6500 });
    assert.equal(result.success, true, result.error);
    assert.equal(result.ready, true, devProcessManager.getLogs(id));
    const actual = new URL(result.detectedUrl);
    if (!composite) assert.equal(Number(actual.port), customPort);
    assert.notEqual(Number(actual.port), oldPort);
    assert.ok(probes.some((url) => new URL(url).port === actual.port));
    const response = await fetch(actual, { signal: AbortSignal.timeout(1000) });
    assert.equal(await response.text(), 'started by npm');
    assert.equal(devProcessManager.getStatus(id).readiness, 'ready');
  });
}

test('real two-service partial override checks the unchanged frontend and keeps it as the readiness entry', { timeout: 15000 }, async (t) => {
  const { root, put } = fixture(t);
  const frontend = await listen(0, http.createServer((_, res) => res.end('unrelated frontend')));
  const oldBackend = await listen();
  t.after(() => close(oldBackend));
  const target = await listen();
  const frontendPort = frontend.address().port;
  const oldBackendPort = oldBackend.address().port;
  const backendPort = target.address().port;
  t.after(() => frontend.listening && close(frontend));
  await close(target);
  put('frontend/package.json', { scripts: { dev: `vite --port ${frontendPort}` } });
  put('backend/package.json', { dependencies: { express: '5' }, scripts: { start: 'node server.cjs' } });
  put('backend/.env', `PORT=${oldBackendPort}\n`);
  put('start.sh', 'touch launched\nnode backend/server.cjs &\nnode frontend/server.cjs &\nwait\n');
  for (const [role, port, variable, pause] of [['frontend', frontendPort, 'FRONTEND_PORT', 1200], ['backend', oldBackendPort, 'BACKEND_PORT', 0]]) {
    put(`${role}/server.cjs`, `
      const http = require('node:http');
      const port = Number(process.env.${variable}) || ${port};
      const server = http.createServer((_, res) => res.end('${role}'));
      setTimeout(() => server.listen(port, '127.0.0.1', () => console.log('Listening on http://127.0.0.1:' + port)), ${pause});
    `);
  }
  const project = { id: 'partial-override', projectDir: root, devCommand: 'bash start.sh',
    customBackendPort: backendPort, frontendUrl: `http://127.0.0.1:${frontendPort}/`, readyTimeoutMs: 5000 };
  t.after(() => devProcessManager.stop(project.id));
  const plan = planLocalLaunch(project, detectLocalProject(root));
  assert.deepEqual(plan.bindings.map(({ role, port }) => [role, port]), [['frontend', frontendPort], ['backend', backendPort]]);
  assert.deepEqual(plan.launchPorts, { frontendPort, backendPort: null });

  const probes = [];
  const launchProject = localLauncher(probes);
  const blocked = await launchProject({ id: project.id }, project);
  assert.equal(blocked.success, false);
  assert.notEqual(blocked.ready, true);
  assert.equal(blocked.code, 'PORT_IN_USE');
  assert.equal(blocked.conflict.role, 'frontend');
  assert.equal(blocked.conflict.port, frontendPort);
  assert.equal(fs.existsSync(path.join(root, 'launched')), false, 'preflight must block before spawning either child');

  await close(frontend);
  for (const healthCheckUrl of [undefined, `http://127.0.0.1:${backendPort}/health`]) {
    probes.length = 0;
    const started = await launchProject({ id: project.id }, { ...project, healthCheckUrl });
    assert.equal(started.success, true, started.error);
    assert.equal(started.ready, true, devProcessManager.getLogs(project.id));
    assert.equal(started.detectedUrl, project.frontendUrl);
    const probePort = healthCheckUrl ? backendPort : frontendPort;
    assert.ok(probes.length && probes.every(url => Number(new URL(url).port) === probePort));
    for (const [port, role] of [[frontendPort, 'frontend'], [backendPort, 'backend']]) {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
      assert.equal(await response.text(), role);
    }
    await devProcessManager.stop(project.id);
  }
});

test('real Vite child started through npm listens on the custom port, with strict mode and an immutable launch snapshot', { timeout: 15000 }, async (t) => {
  const { root, put } = fixture(t);
  const reserved = await listen();
  const target = await listen();
  const oldPort = reserved.address().port;
  const customPort = target.address().port;
  await close(target);
  t.after(() => close(reserved));
  const vite = fs.realpathSync(new URL('../node_modules/.bin/vite', import.meta.url));
  fs.mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true });
  fs.symlinkSync(vite, path.join(root, 'node_modules/.bin/vite'));
  put('index.html', '<h1>Port test</h1>');
  put('package.json', { scripts: { dev: `vite --port ${oldPort} --host 127.0.0.1` } });
  // Keep the old port occupied: a launch that ignores the appended override cannot pass.
  const id = 'port-management-real-vite';
  const plan = planLocalLaunch({ projectDir: root, devCommand: 'npm run dev -- --clearScreen false', customFrontendPort: customPort }, detectProjectPorts(root));
  assert.match(plan.command, /--strictPort$/);
  await devProcessManager.start({ id, cwd: root, ...plan });
  t.after(() => devProcessManager.stop(id));
  plan.launchPorts.frontendPort = oldPort;
  let response;
  for (let i = 0; i < 80 && !response && devProcessManager.getStatus(id).running; i++) {
    response = await fetch(`http://127.0.0.1:${customPort}`, { signal: AbortSignal.timeout(300) }).catch(() => null);
    if (!response) await delay(100);
  }
  assert.ok(response?.ok, devProcessManager.getLogs(id));
  assert.match(await response.text(), /Port test/);
  assert.equal(devProcessManager.getStatus(id).launchPorts.frontendPort, customPort);
});

test('Store keeps a single authority, mirrors both sides in exactly one save and clears custom values', (t) => {
  const { root } = fixture(t);
  const store = new ConfigStore(path.join(root, 'config.json'));
  const project = store.addProject({ id: 'web', projectDir: '/tmp/ports-web', detectedFrontendPort: 5173, detectedBackendPort: 8000,
    frontendUrl: 'https://127.0.0.1:5173/admin' });
  const item = store.addPortfolioItem({ id: 'portfolio', linkedProjectId: project.id, projectDir: project.projectDir });
  const second = store.addPortfolioItem({ id: 'second', projectDir: '/tmp/second' });
  store.updatePortfolioItem(second.id, { linkedProjectId: project.id });
  let saves = 0;
  const save = store.save.bind(store);
  store.save = () => { saves++; save(); };
  store.updatePortfolioItem(item.id, { customFrontendPort: 5180, customBackendPort: 8180, devCommand: 'vite' });
  assert.equal(saves, 1);
  assert.equal(project.frontendUrl, 'https://127.0.0.1:5180/admin');
  for (const row of [project, item, second]) {
    assert.equal(row.frontendPort, 5180);
    assert.equal(row.backendPort, 8180);
    assert.equal(row.devCommand, 'vite');
  }
  store.updateProject(project.id, { customFrontendPort: null, customBackendPort: null });
  assert.equal(saves, 2);
  for (const row of [project, item, second]) {
    assert.equal(row.frontendPort, 5173);
    assert.equal(row.backendPort, 8000);
    assert.equal(row.frontendUrl, 'https://127.0.0.1:5173/admin');
  }
  store.updateProject(project.id, { customFrontendPort: 5280, frontendUrl: 'https://admin.example.test/path' });
  store.updateProject(project.id, { customFrontendPort: null, detectedFrontendPort: null });
  assert.equal(project.frontendPort, null);
  assert.equal(project.frontendUrl, 'https://admin.example.test/path');
});

test('Store adopts unclaimed custom fields on first link and never matches different Compose files by directory', (t) => {
  const { root } = fixture(t);
  const store = new ConfigStore(path.join(root, 'config.json'));
  const web = store.addProject({ id: 'web', projectDir: '/tmp/stack', composePath: '/tmp/stack/web.yml', customFrontendPort: 5199 });
  store.addProject({ id: 'api', projectDir: '/tmp/stack', composePath: '/tmp/stack/api.yml' });
  const item = store.addPortfolioItem({ id: 'p-web', projectDir: '/tmp/stack', composePath: '/tmp/stack/web.yml', customFrontendPort: 5200, customBackendPort: 8250 });
  const updated = store.updatePortfolioItem(item.id, { linkedProjectId: 'web' });
  assert.equal(updated.customFrontendPort, 5199);
  assert.equal(web.customBackendPort, 8250);
  store.syncLauncherProjectsToPortfolio();
  assert.equal(store.getPortfolioItems().length, 2);
  assert.equal(store.getPortfolioItems().find((p) => p.linkedProjectId === 'api').composePath, '/tmp/stack/api.yml');
  const manual = store.addPortfolioItem({ name: 'Manual', frontendUrl: 'http://localhost:4111/hello' });
  assert.equal(manual.frontendPort, 4111);
  store.updatePortfolioItem(manual.id, { frontendUrl: 'http://localhost:4112/hello' });
  assert.equal(manual.frontendPort, 4112);
});

test('invalid ports reject all writes and the whole batch; trusted detection discards renderer metadata', (t) => {
  const { root, put } = fixture(t);
  const store = new ConfigStore(path.join(root, 'config.json'));
  const dir = path.dirname(put('frontend/package.json', { scripts: { dev: 'vite' } }));
  const updates = trustedPortUpdates({ projectDir: dir, detectedFrontendPort: 9999, portEnvKeys: { frontend: 'PATH' }, hostPorts: [9999] }, {}, { add: true });
  assert.equal(updates.detectedFrontendPort, 5173);
  assert.equal(updates.portEnvKeys, undefined);
  assert.equal(updates.hostPorts, undefined);
  for (const port of [0, -1, 65536, 0.5, '8000', 'oops', NaN, Infinity]) {
    assert.throws(() => store.addProject({ id: 'invalid', customFrontendPort: port }), { message: PORT_VALIDATION_ERROR });
    assert.throws(() => store.addPortfolioItemsBatch([{ name: 'valid' }, { name: 'invalid', customBackendPort: port }]), { message: PORT_VALIDATION_ERROR });
    assert.throws(() => trustedPortUpdates({ frontendPort: port }), { message: PORT_VALIDATION_ERROR });
  }
  assert.equal(store.getProjects().length, 0);
  assert.equal(store.getPortfolioItems().length, 0);
  assert.throws(() => store.importConfig(JSON.stringify({ projects: [{ id: 'ok', projectDir: dir }, { id: 'bad', customBackendPort: 0 }] })), /端口号/);
  assert.equal(store.getProjects().length, 0);
});

test('partial composite overrides keep the frontend port and path in the list URL', (t) => {
  const { root, put } = fixture(t);
  put('frontend/package.json', { scripts: { dev: 'vite --port 5173' } });
  put('backend/package.json', { dependencies: { express: '5' }, scripts: { start: 'node server.js' } });
  put('backend/.env', 'PORT=8000\n');
  const project = { projectDir: root, devCommand: 'bash start.sh', frontendUrl: 'http://localhost:5173/app' };

  const frontend = inspectProjectPorts({ ...project, customFrontendPort: 5200 });
  assert.deepEqual(frontend.localPlan.launchPorts, { frontendPort: null, backendPort: 8000 });
  assert.equal(frontend.port, 5200);
  assert.equal(frontend.frontendUrl, 'http://localhost:5200/app');

  const backend = inspectProjectPorts({ ...project, customBackendPort: 8200 });
  assert.deepEqual(backend.localPlan.launchPorts, { frontendPort: 5173, backendPort: null });
  assert.equal(backend.port, 5173);
  assert.equal(backend.frontendUrl, 'http://localhost:5173/app');
});

test('projection keeps explicit health checks separate from the browser and warns about a local port mismatch', (t) => {
  const { root, put } = fixture(t);
  put('package.json', { scripts: { dev: 'vite' } });
  const project = { projectDir: root, customFrontendPort: 5200,
    healthCheckUrl: 'http://localhost:5173/health', frontendUrl: 'https://my-app.orb.local/admin' };
  const result = inspectProjectPorts(project);
  assert.equal(result.frontendUrl, project.frontendUrl);
  assert.equal(result.projection.healthCheckPortMismatch, true);
  assert.equal(result.projection.frontendPort, 5200);
  assert.equal(result.projection.detectedFrontendPort, 5173);
  assert.equal(inspectProjectPorts({ ...project, healthCheckUrl: 'http://127.0.0.1:5200/health' }).projection.healthCheckPortMismatch, false);
});

test('mode-aware conflicts account for authoritative aliases, active roles and middleware only in hybrid', (t) => {
  const { put } = fixture(t);
  const composePath = put('compose.yml', composeFixture);
  const inspected = inspectComposeFile(composePath);
  const project = { ...inspected, id: 'launcher', name: 'Launcher', composePath, launchMode: 'local', activeRoles: ['frontend'], frontendPort: 5173, backendPort: 8011 };
  const mirror = { ...project, id: 'portfolio', linkedProjectId: project.id, frontendPort: 5199 };
  const occupied = collectOccupiedPorts([project], [mirror]);
  assert.deepEqual([...occupied.keys()], [5173]);
  const inferred = { ...project, activeRoles: undefined, devCommand: 'cd frontend && npm run dev' };
  assert.deepEqual(getEffectiveBindings(inferred).map((binding) => binding.port), [5173]);
  const target = { id: 'target', launchMode: 'local', frontendPort: 5173, backendPort: 5173 };
  const conflicts = detectConfiguredPortConflicts(target, occupied);
  assert.equal(conflicts.samePortConflict, true);
  assert.equal(conflicts.hasConflict, true);
  assert.equal(conflicts.frontendConflicts[0].name, 'Launcher');
  assert.deepEqual([...collectOccupiedPorts([project], [mirror], { excludeIds: ['launcher'] })], []);
  assert.deepEqual(getEffectiveBindings({ ...project, launchMode: 'hybrid' }).map((b) => b.port), [5432, 5173]);
});

test('batch planner reserves fixed, unchanged and opposite-side ports; reports fixed and exhausted conflicts', () => {
  const existing = new Map([[5173, [{ id: 'existing', name: 'Existing' }]]]);
  const fixed = { id: 'fixed', launchMode: 'docker', frontendPort: 5174, composePortSupport: { frontend: 'fixed' } };
  const fixedConflict = { ...fixed, id: 'fixed-conflict', frontendPort: 5173 };
  const both = { id: 'both', launchMode: 'local', frontendPort: 5173, backendPort: 5175 };
  const unchanged = { id: 'unchanged', launchMode: 'local', frontendPort: 5176 };
  const result = autoResolveBatchPortConflicts([both, fixed, fixedConflict, unchanged], existing);
  assert.deepEqual(result, { resolvedCount: 1, unresolvedIds: ['fixed-conflict'] });
  assert.equal(both.customFrontendPort, 5177);
  assert.equal(both.customBackendPort, undefined);
  assert.equal(fixedConflict.customFrontendPort, undefined);
  assert.equal(suggestAvailablePort(3306, new Set([3307]), { min: 3305, max: 3308 }), 3308);
  assert.equal(suggestAvailablePort(3306, new Set([3307]), { min: 3306, max: 3307 }), null);
  const full = new Map(Array.from({ length: 65535 - 1024 + 1 }, (_, i) => [i + 1024, []]));
  assert.deepEqual(autoResolveBatchPortConflicts([{ id: 'exhausted', frontendPort: 5173 }], full), { resolvedCount: 0, unresolvedIds: ['exhausted'] });
});

test('port diagnostics does not assign the old Compose port after a custom replacement', async (t) => {
  const oldServer = await listen();
  const newServer = await listen();
  t.after(async () => { await close(oldServer); await close(newServer); });
  const oldPort = oldServer.address().port;
  const newPort = newServer.address().port;
  const { put } = fixture(t);
  const composePath = put('compose.yml', `services:\n  web:\n    ports: ['\${UI_PORT_TEST:-${oldPort}}:80']\n`);
  const item = { composePath, id: 'project', name: 'My web', customFrontendPort: newPort, status: 'stopped' };
  const ports = inspectProjectPorts(item);
  assert.deepEqual(ports.projection.hostPorts, [newPort]);
  const results = await listAllOccupiedPorts([{ ...item, ...ports.projection }]);
  assert.notEqual(results.find((p) => p.port === oldPort)?.projectName, item.name);
  assert.equal(results.find((p) => p.port === newPort)?.projectName, item.name);
});
