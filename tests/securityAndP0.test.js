import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  isContainerRunning,
  isAllowedExternalUrl,
  resolveDirectoryPath,
  maskUriPassword
} from '../electron/services/securityUtils.js';
import {
  isProtectedProcess,
  shouldEscalateToParent,
  killProcess,
  checkPortConflict
} from '../electron/services/portDiagnostics.js';
import { buildDbShellCommand } from '../electron/services/editorOpener.js';

test('isContainerRunning handles Docker state and status formats accurately', () => {
  assert.strictEqual(isContainerRunning({ state: 'running', status: 'Up 2 hours' }), true);
  assert.strictEqual(isContainerRunning({ state: 'Running', status: '' }), true);
  assert.strictEqual(isContainerRunning({ state: '', status: 'Up 5 minutes (healthy)' }), true);
  assert.strictEqual(isContainerRunning({ state: 'exited', status: 'Exited (0) 3 minutes ago' }), false);
  assert.strictEqual(isContainerRunning({ state: 'created', status: '' }), false);
  assert.strictEqual(isContainerRunning(null), false);
  assert.strictEqual(isContainerRunning(undefined), false);
});

test('isAllowedExternalUrl restricts schemes for web and db targets', () => {
  assert.strictEqual(isAllowedExternalUrl('http://localhost:8080', 'web'), true);
  assert.strictEqual(isAllowedExternalUrl('https://frontend.demo.orb.local', 'web'), true);
  assert.strictEqual(isAllowedExternalUrl('file:///etc/passwd', 'web'), false);
  assert.strictEqual(isAllowedExternalUrl('javascript:alert(1)', 'web'), false);
  assert.strictEqual(isAllowedExternalUrl('smb://attacker/share', 'web'), false);

  assert.strictEqual(isAllowedExternalUrl('postgresql://user:pass@localhost:5432/db', 'db'), true);
  assert.strictEqual(isAllowedExternalUrl('mysql://root:pass@localhost:3306/app', 'db'), true);
  assert.strictEqual(isAllowedExternalUrl('redis://:secret@localhost:6379', 'db'), true);
  assert.strictEqual(isAllowedExternalUrl('mongodb+srv://u:p@cluster.local/db', 'db'), true);
  assert.strictEqual(isAllowedExternalUrl('file:///tmp/x.sql', 'db'), false);
  assert.strictEqual(isAllowedExternalUrl('javascript:void(0)', 'db'), false);
});

test('resolveDirectoryPath preserves directory paths and maps files to dirname', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-dir-'));
  const filePath = path.join(tmpDir, 'docker-compose.yml');
  fs.writeFileSync(filePath, 'services: {}');

  try {
    assert.strictEqual(resolveDirectoryPath(tmpDir), tmpDir);
    assert.strictEqual(resolveDirectoryPath(filePath), tmpDir);
    assert.strictEqual(resolveDirectoryPath(''), '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('maskUriPassword masks credentials while preserving non-credential URIs', () => {
  assert.strictEqual(
    maskUriPassword('postgresql://appuser:superSecret!@localhost:5432/appdb'),
    'postgresql://appuser:••••••@localhost:5432/appdb'
  );
  assert.strictEqual(
    maskUriPassword('redis://:redispass@127.0.0.1:6379'),
    'redis://:••••••@127.0.0.1:6379'
  );
  assert.strictEqual(
    maskUriPassword('http://localhost:8080/dashboard'),
    'http://localhost:8080/dashboard'
  );
});

test('isProtectedProcess and shouldEscalateToParent block shells, terminals, IDEs, and OrbStack', () => {
  for (const comm of [
    'zsh',
    '-zsh',
    '/bin/bash',
    'Terminal',
    '/Applications/iTerm2.app/Contents/MacOS/iTerm2',
    '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper',
    'Cursor',
    'Electron',
    '/Applications/OrbStack.app/Contents/MacOS/OrbStack',
    'launchd'
  ]) {
    assert.strictEqual(isProtectedProcess(comm), true, `expected protected: ${comm}`);
    assert.strictEqual(shouldEscalateToParent('node', comm), false, `must not escalate to: ${comm}`);
  }

  assert.strictEqual(isProtectedProcess('/usr/local/bin/node'), false);
  assert.strictEqual(shouldEscalateToParent('nginx: worker process', 'nginx'), true);
  assert.strictEqual(shouldEscalateToParent('gunicorn: worker', '/usr/local/bin/gunicorn'), true);
  assert.strictEqual(shouldEscalateToParent('python', 'php-fpm'), true);
  assert.strictEqual(shouldEscalateToParent('node', 'node'), false);
});

test('killProcess terminates an isolated child HTTP server without harming parent test runner', async () => {
  const script = `
    const http = require('node:http');
    const srv = http.createServer((_, res) => res.end('ok'));
    srv.listen(0, '127.0.0.1', () => {
      process.stdout.write(String(srv.address().port) + '\\n');
    });
    setInterval(() => {}, 10000);
  `;
  const child = spawn(process.execPath, ['-e', script], {
    stdio: ['ignore', 'pipe', 'ignore']
  });

  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Child server failed to start in time')), 5000);
      child.stdout.once('data', (chunk) => {
        clearTimeout(timer);
        resolve(parseInt(chunk.toString().trim(), 10));
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.ok(port > 0, 'child server should bind to a valid port');
    const before = await checkPortConflict(port);
    assert.strictEqual(before.occupied, true);

    const exitPromise = new Promise((resolve) => child.once('exit', resolve));
    const killRes = await killProcess({ pid: child.pid, port });
    assert.strictEqual(killRes.success, true, killRes.message);
    assert.ok(Array.isArray(killRes.killedPids) && killRes.killedPids.includes(child.pid));
    assert.ok(!killRes.killedPids.includes(process.pid), 'parent test runner PID must never be killed');

    await exitPromise;
    const after = await checkPortConflict(port);
    assert.strictEqual(after.occupied, false, 'port should be freed after killProcess');
  } finally {
    try {
      if (!child.killed) child.kill('SIGKILL');
    } catch {}
  }
});

test('buildDbShellCommand safely single-quotes passwords and escapes special characters', () => {
  const cmd = buildDbShellCommand('db_container', {
    type: 'postgres',
    user: 'app user',
    password: "p'a$s;$(id);w d",
    database: 'my;db'
  });
  assert.strictEqual(
    cmd,
    "docker exec -it -e PGPASSWORD='p'\\''a$s;$(id);w d' db_container psql -U 'app user' -d 'my;db'"
  );
});
