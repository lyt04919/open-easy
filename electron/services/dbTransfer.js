import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const EXEC_ENV = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`
};

export function getDumpDir() {
  return path.join(os.homedir(), 'Downloads', 'open-easy-dumps');
}

export function backupDirectory(projectId, serviceName) {
  if (!projectId || !serviceName) throw new Error('缺少备份所属项目或服务');
  const key = createHash('sha256').update(JSON.stringify([projectId, serviceName])).digest('hex');
  return path.join(getDumpDir(), key);
}

/**
 * Lists recent SQL backup snapshots stored under ~/Downloads/open-easy-dumps (or customDir).
 * @param {string} [serviceName='']
 * @param {string|null} [customDir=null]
 */
export function listDatabaseBackups(serviceName = '', customDir = null) {
  const dir = customDir || getDumpDir();
  if (!fs.existsSync(dir)) {
    return [];
  }
  const cleanSvc = (serviceName || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase();
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.sql')) continue;
    const fullPath = path.join(dir, entry.name);
    try {
      const st = fs.statSync(fullPath);
      if (st.size <= 0) continue;
      const lowerName = entry.name.toLowerCase();
      if (cleanSvc && !lowerName.startsWith(`backup_${cleanSvc}_`)) continue;
      results.push({
        fileName: entry.name,
        filePath: fullPath,
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs
      });
    } catch {}
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, 15);
}

/**
 * One-click database SQL dump backup via docker compose exec -T (streamed without shell)
 */
export async function dumpDatabase(composeFilePath, serviceName, dbType, dbConfig = {}, projectId) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  const cleanSvc = (serviceName || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanSvc) {
    throw new Error('服务名无效');
  }
  const type = (dbType || '').toLowerCase();
  if (type !== 'postgres' && type !== 'postgresql' && type !== 'mysql' && type !== 'mariadb') {
    throw new Error(`暂不支持导出 ${dbType} 类型的数据库`);
  }

  const dumpDir = backupDirectory(projectId, serviceName);
  fs.mkdirSync(dumpDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dumpFileName = `backup_${cleanSvc}_${timestamp}_${randomUUID().slice(0, 8)}.sql`;
  const targetFile = path.join(dumpDir, dumpFileName);

  const user = String(dbConfig.user || (type === 'mysql' || type === 'mariadb' ? 'root' : 'postgres'));
  const db = String(dbConfig.db || dbConfig.database || '');
  const password = String(dbConfig.password || '');

  const args = ['compose', '-f', composeFilePath, 'exec', '-T'];
  if (type === 'postgres' || type === 'postgresql') {
    if (password) {
      args.push('-e', `PGPASSWORD=${password}`);
    }
    args.push(cleanSvc, 'pg_dump', '-U', user, db || 'postgres');
  } else {
    if (password) {
      args.push('-e', `MYSQL_PWD=${password}`);
    }
    args.push(cleanSvc, 'mysqldump', '-u', user, db || '--all-databases');
  }

  const child = spawn('docker', args, { cwd: path.dirname(composeFilePath), env: EXEC_ENV });
  await writeDatabaseBackup(child, targetFile);
  return { success: true, filePath: targetFile, fileName: dumpFileName };
}

// 只有导出进程成功退出且文件写入完成，快照才对历史列表可见。
export async function writeDatabaseBackup(child, targetFile) {
  const partial = targetFile + '.partial';
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    if (stderr.length < 16384) stderr += chunk.toString();
  });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `数据库导出失败 (退出码 ${code})`));
    });
  });
  const output = fs.createWriteStream(partial, { flags: 'wx', mode: 0o600 });
  const written = pipeline(child.stdout, output);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('数据库导出超时 (>60s)')), 60000);
  });
  try {
    await Promise.race([Promise.all([exited, written]), timeout]);
    if (!fs.statSync(partial).size) throw new Error('转储文件生成为空，请检查容器状态与数据库凭证');
    fs.renameSync(partial, targetFile);
  } catch (err) {
    child.kill('SIGTERM');
    output.destroy();
    await written.catch(() => {});
    fs.rmSync(partial, { force: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Restore SQL script into database via docker compose exec -T (streamed without shell)
 */
export async function restoreDatabase(composeFilePath, serviceName, dbType, dbConfig = {}, sqlFilePath) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  const cleanSvc = (serviceName || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanSvc) {
    throw new Error('服务名无效');
  }
  if (!sqlFilePath || !fs.existsSync(sqlFilePath)) {
    throw new Error('SQL 脚本文件不存在');
  }

  const type = (dbType || '').toLowerCase();
  if (type !== 'postgres' && type !== 'postgresql' && type !== 'mysql' && type !== 'mariadb') {
    throw new Error(`暂不支持还原 ${dbType} 类型的数据库`);
  }

  const user = String(dbConfig.user || (type === 'mysql' || type === 'mariadb' ? 'root' : 'postgres'));
  const db = String(dbConfig.db || dbConfig.database || '');
  const password = String(dbConfig.password || '');

  const args = ['compose', '-f', composeFilePath, 'exec', '-T'];
  if (type === 'postgres' || type === 'postgresql') {
    if (password) {
      args.push('-e', `PGPASSWORD=${password}`);
    }
    args.push(cleanSvc, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', user, db || 'postgres');
  } else {
    if (password) {
      args.push('-e', `MYSQL_PWD=${password}`);
    }
    args.push(cleanSvc, 'mysql', '-u', user);
    if (db) {
      args.push(db);
    }
  }

  await new Promise((resolve, reject) => {
    const dir = path.dirname(composeFilePath);
    const child = spawn('docker', args, { cwd: dir, env: EXEC_ENV });
    const inStream = fs.createReadStream(sqlFilePath);
    let stderr = '';
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      inStream.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {}
      fail(new Error('数据库还原超时 (>120s)'));
    }, 120000);

    inStream.pipe(child.stdin);
    inStream.on('error', (err) => {
      try {
        child.kill('SIGTERM');
      } catch {}
      fail(err);
    });
    child.stdin.on('error', () => {
      // Ignore EPIPE when child exits early; handled on close
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 16384) stderr += chunk.toString();
    });
    child.on('error', (err) => fail(err));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || `数据库还原失败 (退出码 ${code})`));
      } else {
        resolve();
      }
    });
  });

  return { success: true, serviceName: cleanSvc, sqlFilePath, fileName: path.basename(sqlFilePath) };
}
