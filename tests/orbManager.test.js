import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectComposeFile, getProjectLogs } from '../electron/services/orbManager.js';

test('inspectComposeFile parses Vue compose fixture and uses composite mtime cache', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-vue-fixture-'));
  const composePath = path.join(tmpDir, 'docker-compose.yml');

  fs.writeFileSync(
    composePath,
    `
services:
  web-vue:
    image: nginx:alpine
    ports:
      - "8081:80"
    labels:
      - "framework=vue"
`,
    'utf8'
  );

  try {
    const res1 = inspectComposeFile(composePath);
    const res2 = inspectComposeFile(composePath);
    assert.strictEqual(res1, res2, 'consecutive calls should return cached object reference');
    assert.ok(res1.hostPorts.includes(8081), 'should include frontend port 8081');
    assert.strictEqual(res1.tech, 'Vue', 'should identify Vue');
    assert.strictEqual(res1.frontendPort, 8081);
    assert.strictEqual(res1.defaultUrl, 'http://localhost:8081');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getProjectLogs handles non-existent file gracefully', async () => {
  const res = await getProjectLogs('/non/existent/path/docker-compose.yml');
  assert.strictEqual(res.success, false);
});

test('inspectComposeFile prioritizes frontend over backend/adminer in multi-service fixtures', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-multiservice-'));
  const javaCompose = path.join(tmpDir, 'java-compose.yml');
  const adminerCompose = path.join(tmpDir, 'adminer-compose.yml');

  fs.writeFileSync(
    javaCompose,
    `
services:
  backend-api:
    image: openjdk:21
    ports:
      - "8080:8080"
  web-frontend:
    image: nginx:alpine
    ports:
      - "90:80"
`,
    'utf8'
  );

  fs.writeFileSync(
    adminerCompose,
    `
services:
  postgres:
    image: postgres:15
    ports:
      - "5432:5432"
  adminer:
    image: adminer:latest
    ports:
      - "9090:8080"
  client-portal:
    image: node:20
    ports:
      - "3000:3000"
`,
    'utf8'
  );

  try {
    const res1 = inspectComposeFile(javaCompose);
    assert.strictEqual(res1.frontendPort, 90, 'should pick frontend port 90 instead of backend 8080');
    assert.strictEqual(res1.defaultUrl, 'http://localhost:90');

    const res2 = inspectComposeFile(adminerCompose);
    assert.strictEqual(res2.frontendPort, 3000, 'should pick frontend port 3000 instead of adminer 9090');
    assert.strictEqual(res2.defaultUrl, 'http://localhost:3000');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inspectComposeFile handles non-existent file gracefully', () => {
  const res = inspectComposeFile('/non/existent/path/docker-compose.yml');
  assert.strictEqual(res.services.length, 0);
  assert.strictEqual(res.defaultUrl, 'http://localhost:3000');
});
