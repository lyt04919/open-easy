import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnvDocument, serializeEnvDocument, formatEnvValue } from '../src/utils/envParser.js';
import { inspectComposeFile, invalidateComposeCache } from '../electron/services/composeParser.js';
import { ConfigStore } from '../electron/services/store.js';
import { detectDatabaseService } from '../shared/databaseHelper.js';

test('envParser preserves comments, blank lines, quotes values safely, and handles add/remove', () => {
  const original = [
    '# Primary service config',
    '',
    'PORT=8080',
    'export APP_NAME="Open Easy"',
    'DB_PASSWORD=oldpass',
    'TO_DELETE=1'
  ].join('\n');

  const { lines, rows } = parseEnvDocument(original);
  assert.strictEqual(rows.length, 4);
  assert.strictEqual(rows[1].key, 'APP_NAME');
  assert.strictEqual(rows[1].value, 'Open Easy');

  // Update DB_PASSWORD with spaces and # char; remove TO_DELETE; add NEW_KEY
  const editedRows = rows
    .filter((r) => r.key !== 'TO_DELETE')
    .map((r) => (r.key === 'DB_PASSWORD' ? { ...r, value: 'pass with # hash' } : r));
  editedRows.push({ key: 'NEW_KEY', value: 'hello world' });

  const serialized = serializeEnvDocument(editedRows, lines);
  assert.ok(serialized.includes('# Primary service config'), 'comments must be preserved');
  assert.ok(serialized.includes('\n\nPORT=8080'), 'blank lines and untouched lines must remain intact');
  assert.ok(serialized.includes('DB_PASSWORD="pass with # hash"'), 'special chars must be quoted');
  assert.ok(!serialized.includes('TO_DELETE'), 'deleted key must be removed');
  assert.ok(serialized.includes('NEW_KEY="hello world"'), 'new key with space must be quoted');
  assert.strictEqual(formatEnvValue('plain_123'), 'plain_123');
});

test('composeParser handles YAML anchors, inline ports, object env, long port syntax, env_file, and env mtime invalidation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-yaml-test-'));
  const envPath = path.join(tmpDir, '.env');
  const serviceEnvPath = path.join(tmpDir, '.env.db');
  const composePath = path.join(tmpDir, 'docker-compose.yml');

  fs.writeFileSync(envPath, 'WEB_PORT=5175\n', 'utf8');
  fs.writeFileSync(serviceEnvPath, 'POSTGRES_USER=yamluser\nPOSTGRES_PASSWORD=yamlpass\nPOSTGRES_DB=yamldb\n', 'utf8');

  fs.writeFileSync(
    composePath,
    `
name: anchor-demo
x-common: &common-env
  NODE_ENV: development
  API_URL: http://localhost:4000

services:
  web:
    image: node:20-alpine
    ports: ["\${WEB_PORT:-3000}:3000"]
    environment:
      <<: *common-env
      EXTRA_FLAG: "true"
  gateway:
    image: nginx:alpine
    ports:
      - target: 80
        published: 8095
  primary-data:
    image: postgres:16-alpine
    env_file:
      - .env.db
    ports:
      - "5439:5432"
`,
    'utf8'
  );

  try {
    const inspected = inspectComposeFile(composePath);
    assert.strictEqual(inspected.orbProjectName, 'anchor-demo');
    assert.ok(inspected.hostPorts.includes(5175), 'inline port placeholder should resolve to 5175');
    assert.ok(inspected.hostPorts.includes(8095), 'long port syntax published port should resolve to 8095');
    assert.ok(inspected.hostPorts.includes(5439), 'db port should be parsed');
    assert.strictEqual(inspected.frontendPort, 5175);

    const webSvc = inspected.parsedServices.find((s) => s.name === 'web');
    assert.ok(webSvc.environment.includes('NODE_ENV=development'), 'YAML anchor merge keys should be resolved');

    assert.strictEqual(inspected.databases.length, 1);
    assert.strictEqual(inspected.databases[0].user, 'yamluser');
    assert.strictEqual(inspected.databases[0].password, 'yamlpass');
    assert.strictEqual(inspected.databases[0].database, 'yamldb');
    assert.strictEqual(inspected.databases[0].port, 5439);

    // Modify .env after a tiny tick so mtime changes and verify cache invalidates automatically
    await new Promise((r) => setTimeout(r, 25));
    fs.writeFileSync(envPath, 'WEB_PORT=5188\n', 'utf8');
    const updated = inspectComposeFile(composePath);
    assert.strictEqual(updated.frontendPort, 5188, 'modifying .env must invalidate compose cache');
  } finally {
    invalidateComposeCache(composePath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ConfigStore saves atomically without leaving tmp files and backs up corrupted JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-store-atomic-'));
  const cfgPath = path.join(tmpDir, 'config.json');

  try {
    const store = new ConfigStore(cfgPath);
    store.addProject({ id: 'p1', name: 'Atomic', composePath: '/tmp/p1/docker-compose.yml' });
    const filesAfterSave = fs.readdirSync(tmpDir);
    assert.strictEqual(filesAfterSave.some((f) => f.endsWith('.tmp')), false, 'no tmp file should remain');

    // Write corrupted JSON and reload
    fs.writeFileSync(cfgPath, '{ invalid json !!!', 'utf8');
    const recovered = new ConfigStore(cfgPath);
    assert.deepStrictEqual(recovered.getProjects(), []);
    const filesAfterCorrupt = fs.readdirSync(tmpDir);
    assert.ok(
      filesAfterCorrupt.some((f) => f.includes('.corrupt.') && f.endsWith('.bak')),
      'corrupted config should be backed up instead of silently discarded'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shared databaseHelper detects generic service names via env vars without hardcoded personal names', () => {
  const genericPg = detectDatabaseService(
    'app-storage',
    '5432:5432',
    'POSTGRES_USER=dev\nPOSTGRES_PASSWORD=devpwd\nPOSTGRES_DB=core'
  );
  assert.strictEqual(genericPg.isDb, true);
  assert.strictEqual(genericPg.type, 'postgres');
  assert.strictEqual(genericPg.uri, 'postgresql://dev:devpwd@localhost:5432/core');

  const nonDb = detectDatabaseService('student-db', '8080:8080', 'APP_ENV=prod');
  assert.strictEqual(nonDb.isDb, false, 'generic unrelated name without db signals should not hardcode match');
});
