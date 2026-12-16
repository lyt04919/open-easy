import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  detectLocalProject,
  detectComposeBuildInfo,
  checkSourceStale
} from '../electron/services/projectDetector.js';
import {
  extractUrlFromOutput,
  DevProcessManager
} from '../electron/services/devProcessManager.js';
import { getGridCols } from '../src/composables/useKeyboardNav.js';

test('detectLocalProject detects Node+pnpm+Vite, Next, Python, Go, and Compose dev overrides', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-detect-'));
  try {
    // 1. pnpm + Vite
    const viteDir = path.join(baseDir, 'vite-app');
    fs.mkdirSync(viteDir);
    fs.writeFileSync(path.join(viteDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0');
    fs.writeFileSync(
      path.join(viteDir, 'package.json'),
      JSON.stringify({
        name: 'vite-app',
        scripts: { dev: 'vite', build: 'vite build' },
        devDependencies: { vite: '^5.0.0', vue: '^3.4.0' }
      })
    );
    const viteRes = detectLocalProject(viteDir);
    assert.equal(viteRes.hasCompose, false);
    assert.equal(viteRes.hasDevConfig, true);
    assert.equal(viteRes.devCommand, 'pnpm dev');
    assert.equal(viteRes.tech, 'Vue');
    assert.equal(viteRes.frontendPort, 5173);
    assert.equal(viteRes.detectedScripts.length, 2);

    // 2. npm + Next with custom --port
    const nextDir = path.join(baseDir, 'next-app');
    fs.mkdirSync(nextDir);
    fs.writeFileSync(
      path.join(nextDir, 'package.json'),
      JSON.stringify({
        name: 'next-app',
        scripts: { dev: 'next dev --port 3100' },
        dependencies: { next: '^14.0.0', react: '^18.0.0' }
      })
    );
    const nextRes = detectLocalProject(nextDir);
    assert.equal(nextRes.devCommand, 'npm run dev');
    assert.equal(nextRes.tech, 'Next.js');
    assert.equal(nextRes.frontendPort, 3100);

    // 3. Python FastAPI
    const pyDir = path.join(baseDir, 'py-api');
    fs.mkdirSync(pyDir);
    fs.writeFileSync(path.join(pyDir, 'requirements.txt'), 'fastapi\nuvicorn\n');
    fs.writeFileSync(path.join(pyDir, 'main.py'), 'app = None\n');
    const pyRes = detectLocalProject(pyDir);
    assert.equal(pyRes.tech, 'Python');
    assert.equal(pyRes.devCommand, 'uvicorn main:app --reload');
    assert.equal(pyRes.frontendPort, null);
    assert.equal(pyRes.backendPort, 8000);
    assert.equal(pyRes.defaultUrl, 'http://localhost:8000');

    // 4. Go module
    const goDir = path.join(baseDir, 'go-svc');
    fs.mkdirSync(goDir);
    fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/svc\n');
    const goRes = detectLocalProject(goDir);
    assert.equal(goRes.tech, 'Go');
    assert.equal(goRes.devCommand, 'go run .');
    assert.equal(goRes.frontendPort, null);
    assert.equal(goRes.portConfidence.backend, 'default');

    // 5. Docker Compose + dev override
    const composeDir = path.join(baseDir, 'compose-app');
    fs.mkdirSync(composeDir);
    fs.writeFileSync(path.join(composeDir, 'docker-compose.yml'), 'services:\n  web:\n    build: .\n');
    fs.writeFileSync(path.join(composeDir, 'docker-compose.dev.yml'), 'services:\n  web:\n    volumes:\n      - .:/app\n');
    const compRes = detectLocalProject(composeDir);
    assert.equal(compRes.hasCompose, true);
    assert.deepEqual(compRes.composeOverrides, ['docker-compose.dev.yml']);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('detectComposeBuildInfo and checkSourceStale inspect buildability and staleness', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-build-'));
  try {
    const watchCompose = path.join(dir, 'docker-compose.yml');
    fs.writeFileSync(
      watchCompose,
      [
        'services:',
        '  web:',
        '    build: .',
        '    develop:',
        '      watch:',
        '        - action: sync',
        '          path: ./src',
        '          target: /app/src'
      ].join('\n')
    );
    const info = detectComposeBuildInfo(watchCompose);
    assert.deepEqual(info, { hasBuild: true, hasWatch: true });

    const imgCompose = path.join(dir, 'image-only.yml');
    fs.writeFileSync(imgCompose, 'services:\n  redis:\n    image: redis:7\n');
    assert.deepEqual(detectComposeBuildInfo(imgCompose), { hasBuild: false, hasWatch: false });

    // Staleness checks
    assert.equal(checkSourceStale(dir, { hasBuild: false, gitDirty: true }).sourceChanged, false);
    assert.equal(checkSourceStale(dir, { hasBuild: true, gitDirty: true }).sourceChanged, true);

    const srcDir = path.join(dir, 'src');
    fs.mkdirSync(srcDir);
    const appFile = path.join(srcDir, 'index.js');
    fs.writeFileSync(appFile, 'console.log(1);');
    const now = Date.now();
    assert.equal(
      checkSourceStale(dir, { hasBuild: true, gitDirty: false, lastBuiltAt: now - 5000 }).sourceChanged,
      true
    );
    assert.equal(
      checkSourceStale(dir, { hasBuild: true, gitDirty: false, lastBuiltAt: now + 60000 }).sourceChanged,
      false
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractUrlFromOutput parses ANSI URLs, normalizes 0.0.0.0, and handles port-only lines', () => {
  const viteOut = '\x1b[32m➜\x1b[0m  \x1b[1mLocal:\x1b[0m   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[0m/\x1b[0m';
  assert.deepEqual(extractUrlFromOutput(viteOut), { url: 'http://localhost:5173', port: 5173 });

  assert.deepEqual(extractUrlFromOutput('Server ready on http://0.0.0.0:3000'), {
    url: 'http://localhost:3000',
    port: 3000
  });

  assert.deepEqual(extractUrlFromOutput('INFO:     Uvicorn listening on port 8000'), {
    url: 'http://localhost:8000',
    port: 8000
  });

  assert.equal(extractUrlFromOutput('Compiling modules...'), null);
});

test('DevProcessManager spawns, streams logs, captures URL, and cleanly kills process group', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-proc-'));
  const scriptPath = path.join(dir, 'dummy-dev.mjs');
  fs.writeFileSync(
    scriptPath,
    [
      'console.log("Booting dev server...");',
      'console.log("Ready at http://127.0.0.1:43219");',
      'setInterval(() => {}, 1000);'
    ].join('\n')
  );

  const mgr = new DevProcessManager();
  try {
    let seenUrl = '';
    const cmd = `"${process.execPath}" "${scriptPath}"`;
    const started = await mgr.start({
      id: 'test-dev-1',
      cwd: dir,
      command: cmd,
      onUrlDetected: (d) => {
        seenUrl = d.url;
      }
    });
    assert.ok(started.pid > 0);

    // Wait briefly for stdout flush
    const deadline = Date.now() + 3000;
    while (!seenUrl && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }

    const status = mgr.getStatus('test-dev-1');
    assert.equal(status.running, true);
    assert.equal(status.detectedUrl, 'http://127.0.0.1:43219');
    assert.equal(status.detectedPort, 43219);
    assert.match(mgr.getLogs('test-dev-1'), /Booting dev server/);

    await mgr.stop('test-dev-1');
    const afterStop = mgr.getStatus('test-dev-1');
    assert.equal(afterStop.running, false);
    assert.equal(afterStop.status, 'stopped');

    // Verify OS process no longer exists
    let alive = true;
    try {
      process.kill(started.pid, 0);
    } catch {
      alive = false;
    }
    assert.equal(alive, false);

    // Check stopAll on idle manager
    const allRes = await mgr.stopAll();
    assert.equal(allRes.stoppedCount, 0);
  } finally {
    await mgr.stopAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('useKeyboardNav getGridCols returns 1 for list view', () => {
  assert.equal(getGridCols('list', 1440), 1);
  assert.equal(getGridCols('list', 700), 1);
  assert.equal(getGridCols('launchpad', 1400), 6);
});

test('main.js stops active Compose containers regardless of switched launchMode', () => {
  const mainPath = new URL('../electron/main.js', import.meta.url);
  const source = fs.readFileSync(mainPath, 'utf8');

  assert.equal(source.includes('async function stopComposeIfRunning('), true);
  assert.equal(source.includes("mode !== 'local'"), false);
  assert.equal(source.includes("launchMode !== 'local'"), false);
});

test('detectLocalProject discovers frontend subdir package.json and root startup shell scripts', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-sub-'));
  try {
    // 1. Subdir frontend/package.json without root package.json
    const subOnlyDir = path.join(baseDir, 'sub-only');
    fs.mkdirSync(path.join(subOnlyDir, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(subOnlyDir, 'docker-compose.yml'), 'services:\n  frontend:\n    build: ./frontend\n');
    fs.writeFileSync(
      path.join(subOnlyDir, 'frontend', 'package.json'),
      JSON.stringify({
        name: 'frontend',
        scripts: { dev: 'vite', build: 'vite build' },
        devDependencies: { vite: '^5.0.0', vue: '^3.4.0' }
      })
    );
    const subRes = detectLocalProject(subOnlyDir);
    assert.equal(subRes.hasDevConfig, true);
    assert.equal(subRes.devCommand, 'cd frontend && npm run dev');
    assert.equal(subRes.tech, 'Vue');

    // 2. Root startup shell script alongside frontend subdir
    const scriptDir = path.join(baseDir, 'with-script');
    fs.mkdirSync(path.join(scriptDir, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(scriptDir, '一键启动.sh'), '#!/bin/bash\necho hi\n');
    fs.writeFileSync(
      path.join(scriptDir, 'frontend', 'package.json'),
      JSON.stringify({
        name: 'frontend',
        scripts: { dev: 'vite' },
        devDependencies: { vite: '^5.0.0' }
      })
    );
    const scriptRes = detectLocalProject(scriptDir);
    assert.equal(scriptRes.hasDevConfig, true);
    assert.equal(scriptRes.devCommand, 'bash "./一键启动.sh"');
    assert.ok(scriptRes.detectedScripts.some((s) => s.command === 'cd frontend && npm run dev'));
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('DevProcessManager can stop a process group after the startup script exits successfully', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-background-'));
  const manager = new DevProcessManager();
  let pgid;
  try {
    fs.writeFileSync(path.join(dir, 'start.sh'), 'nohup sleep 30 </dev/null >service.log 2>&1 &\nexit 0\n');
    let onExit;
    const exited = new Promise((resolve) => { onExit = resolve; });
    const started = await manager.start({ id: 'background', cwd: dir, command: 'bash ./start.sh', onExit });
    pgid = started.pid;
    assert.equal((await exited).code, 0);
    assert.deepEqual(manager.activeIds(), ['background']);
    assert.equal(manager.getStatus('background').pgid, pgid);

    const entry = manager.entries.get('background');
    await entry.identityTask;
    const original = entry.members;
    entry.members = new Map([...original.keys()].map((pid) => [pid, 'different start time']));
    try {
      await assert.rejects(manager.stop('background'), /无法确认进程组身份/);
      assert.deepEqual(manager.activeIds(), ['background']);
    } finally {
      entry.members = original;
    }

    assert.deepEqual(await manager.stop('background'), { stopped: true });
    assert.deepEqual(manager.activeIds(), []);
  } finally {
    if (pgid && manager.activeIds().includes('background')) process.kill(-pgid, 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
