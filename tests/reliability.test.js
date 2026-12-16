import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { ConfigStore } from '../electron/services/store.js';
import { backupDirectory, listDatabaseBackups, writeDatabaseBackup } from '../electron/services/dbTransfer.js';
import { sleepAllProjects } from '../electron/services/orbManager.js';

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-easy-reliability-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('failed config write rolls back the project and preserves its README', (t) => {
  const dir = temporaryDirectory(t);
  const store = new ConfigStore(path.join(dir, 'config.json'));
  const { id } = store.addPortfolioItem({ name: 'demo', projectDir: dir, kind: 'service' });
  store.savePortfolioReadme(id, 'notes', 'manual');
  store.filePath = path.join(dir, 'config.json', 'blocked');
  assert.throws(() => store.removePortfolioItem(id), /配置保存失败/);
  assert.equal(store.getPortfolioItems()[0].id, id);
  assert.equal(store.getPortfolioReadme(id).content, 'notes');
});

test('backup directory separates projects and services', () => {
  assert.notEqual(backupDirectory('a', 'db'), backupDirectory('b', 'db'));
  assert.notEqual(backupDirectory('a', 'db'), backupDirectory('a', 'db_test'));
});

test('only a successful nonempty dump appears in the restore list', async (t) => {
  const dir = temporaryDirectory(t);
  const file = path.join(dir, 'backup_db_demo.sql');
  for (const [code, sql] of [[1, 'incomplete'], [0, ''], [0, 'SELECT 1;']]) {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), kill() {}
    });
    const result = writeDatabaseBackup(child, file);
    child.stdout.end(sql);
    assert.deepEqual(listDatabaseBackups('db', dir), []);
    child.emit('close', code);
    if (code || !sql) {
      await assert.rejects(result);
      assert.deepEqual(fs.readdirSync(dir), []);
    } else {
      await result;
      assert.equal(fs.readFileSync(file, 'utf8'), sql);
      assert.equal(listDatabaseBackups('db', dir).length, 1);
    }
  }
});

test('sleep reports partial failure and preserves zero successes', async () => {
  const manager = {
    activeIds: () => ['first', 'second'],
    async stop(id) {
      if (id === 'second') throw new Error('stop failed');
      return { stopped: true };
    }
  };
  assert.deepEqual(await sleepAllProjects([], manager), { stoppedCount: 1, failedCount: 1 });
  manager.activeIds = () => ['second'];
  assert.deepEqual(await sleepAllProjects([], manager), { stoppedCount: 0, failedCount: 1 });
});
