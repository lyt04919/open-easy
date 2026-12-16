import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ANSI_REGEX = /\x1b\[[0-9;]*[a-zA-Z]/g;
const MAX_LOG_LINES = 600;

function stripAnsi(str = '') {
  return String(str).replace(ANSI_REGEX, '');
}

/**
 * Extracts a local HTTP/HTTPS URL or listening port from dev server stdout/stderr text.
 * Normalizes `0.0.0.0` and `[::1]` hosts to `localhost`.
 * @param {string} text
 * @returns {{ url: string, port: number } | null}
 */
export function extractUrlFromOutput(text = '') {
  const clean = stripAnsi(text);
  if (!clean) return null;

  const urlRegex = /(https?:\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})([^\s'"`)\]]*)?/i;
  const urlMatch = clean.match(urlRegex);
  if (urlMatch) {
    const proto = urlMatch[1].toLowerCase();
    const rawHost = urlMatch[2].toLowerCase();
    const host = rawHost === '0.0.0.0' || rawHost === '[::1]' ? 'localhost' : rawHost;
    const port = parseInt(urlMatch[3], 10);
    if (port > 0 && port <= 65535) {
      const suffix = urlMatch[4] && urlMatch[4] !== '/' ? urlMatch[4] : '';
      return {
        url: `${proto}${host}:${port}${suffix}`,
        port
      };
    }
  }

  const portMatch = clean.match(/(?:listening on(?:\s+port)?|started server on(?:\s+port)?)\s*:?\s*(\d{2,5})\b/i);
  if (portMatch) {
    const port = parseInt(portMatch[1], 10);
    if (port > 0 && port <= 65535) {
      return {
        url: `http://localhost:${port}`,
        port
      };
    }
  }

  return null;
}

function buildEnrichedEnv(extraEnv = {}) {
  const home = os.homedir();
  const pathParts = [
    path.dirname(process.execPath),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    path.join(home, '.volta', 'bin'),
    path.join(home, '.local', 'share', 'vite-plus', 'bin'),
    path.join(home, '.local', 'share', 'pnpm'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.local', 'bin'),
    '/usr/local/go/bin',
    path.join(home, 'go', 'bin')
  ];

  const nvmDir = path.join(home, '.nvm', 'versions', 'node');
  try {
    if (fs.existsSync(nvmDir)) {
      const versions = fs.readdirSync(nvmDir).filter((v) => !v.startsWith('.')).sort();
      if (versions.length > 0) {
        const latestBin = path.join(nvmDir, versions[versions.length - 1], 'bin');
        if (fs.existsSync(latestBin)) {
          pathParts.unshift(latestBin);
        }
      }
    }
  } catch {}

  const existingPath = process.env.PATH ? process.env.PATH.split(':') : [];
  const deduped = Array.from(new Set([...pathParts, ...existingPath].filter(Boolean))).join(':');

  return {
    ...process.env,
    FORCE_COLOR: '1',
    ...extraEnv,
    PATH: deduped
  };
}

export class DevProcessManager {
  constructor() {
    this.entries = new Map();
    this.nextLaunchToken = 0;
  }

  _appendLog(entry, chunkText) {
    const normalized = String(chunkText || '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === lines.length - 1 && line === '') continue;
      entry.logs.push(line);
    }
    if (entry.logs.length > MAX_LOG_LINES) {
      entry.logs.splice(0, entry.logs.length - MAX_LOG_LINES);
    }
  }

  /**
   * Starts a local development command under an isolated detached process group.
   */
  async start({ id, cwd, command, env = {}, launchPorts = null, configuredPorts = launchPorts, watch = false, onLog, onUrlDetected, onExit, beforeSpawn }) {
    if (!id) throw new Error('缺少项目标识 id');
    if (!command || !String(command).trim()) throw new Error('未配置本地启动命令');
    if (!cwd || !fs.existsSync(cwd)) throw new Error(`项目目录不存在: ${cwd}`);

    await this.stop(id);
    beforeSpawn?.();

    const shellBin = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
    const child = spawn(shellBin, ['-lc', command], {
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildEnrichedEnv(env)
    });

    const entry = {
      id,
      proc: child,
      pid: child.pid,
      pgid: child.pid,
      members: new Map(),
      readiness: null,
      exit: null,
      command,
      cwd,
      status: 'starting',
      startedAt: Date.now(),
      token: ++this.nextLaunchToken,
      detectedUrl: '',
      detectedPort: null,
      watch,
      launchPorts: launchPorts && { ...launchPorts },
      configuredPorts: configuredPorts && { ...configuredPorts },
      exitCode: null,
      stopping: false,
      logs: []
    };
    this.entries.set(id, entry);
    entry.identityTask = this.groupMembers(entry.pgid).then((members) => {
      entry.members = members;
    }).catch(() => {});

    const handleChunk = (chunk) => {
      const str = chunk.toString();
      this._appendLog(entry, str);
      if (typeof onLog === 'function') {
        try {
          onLog(str);
        } catch {}
      }
      const detected = extractUrlFromOutput(str);
      if (detected) {
        const changed = detected.url !== entry.detectedUrl;
        entry.detectedUrl = detected.url;
        entry.detectedPort = detected.port;
        if (entry.status === 'starting') {
          entry.status = 'running';
        }
        if (changed && typeof onUrlDetected === 'function') {
          try {
            onUrlDetected(detected);
          } catch {}
        }
      } else if (entry.status === 'starting' && entry.logs.length >= 2) {
        entry.status = 'running';
      }
    };

    if (child.stdout) child.stdout.on('data', handleChunk);
    if (child.stderr) child.stderr.on('data', handleChunk);

    child.on('exit', (code, signal) => {
      const current = this.entries.get(id);
      if (current && current.proc === child) {
        current.proc = null;
        current.pid = null;
        current.exitCode = code;
        current.exit = { code, signal };
        if (!current.stopping && this.groupAlive(current)) {
          const pgid = current.pgid;
          current.identityTask = current.identityTask.then(async () => {
            const members = await this.groupMembers(pgid);
            // The original shell just exited. A replacement leader cannot establish ownership.
            if (current.pgid === pgid && !members.has(pgid)) current.members = members;
          }).catch(() => {});
        }
        current.status = current.stopping || code === 0
          ? 'stopped'
          : 'error';
      }
      if (typeof onExit === 'function') {
        try {
          onExit({ id, code, signal, stoppedIntentionally: Boolean(entry.stopping) });
        } catch {}
      }
    });

    child.on('error', (err) => {
      this._appendLog(entry, `[进程启动错误] ${err.message}`);
      const current = this.entries.get(id);
      if (current && current.proc === child) {
        current.proc = null;
        current.pid = null;
        current.status = 'error';
        current.exit = { error: err.message };
      }
      if (typeof onLog === 'function') {
        try {
          onLog(`[进程启动错误] ${err.message}\n`);
        } catch {}
      }
    });

    // If process stays alive shortly without exiting, promote from 'starting' to 'running'
    setTimeout(() => {
      const current = this.entries.get(id);
      if (current && current.proc === child && !current.stopping && current.status === 'starting') {
        current.status = 'running';
      }
    }, 800).unref?.();

    return { pid: child.pid, startedAt: entry.startedAt, token: entry.token };
  }

  groupAlive(entry) {
    if (!entry?.pgid) return false;
    try {
      process.kill(-entry.pgid, 0);
      return true;
    } catch (err) {
      // A zero-signal probe can return EPERM for an existing (or exiting) group.
      // Treat it as live, but still require confirmGroup before sending a signal.
      if (err.code === 'EPERM') return true;
      if (err.code !== 'ESRCH') throw err;
      entry.pgid = null;
      return false;
    }
  }

  async groupMembers(pgid) {
    if (!pgid) return new Map();
    const { stdout } = await execFileAsync('/bin/ps', ['-ax', '-o', 'pid=,pgid=,lstart='], {
      timeout: 1000, env: { ...process.env, LC_ALL: 'C' }
    });
    const members = new Map();
    for (const line of stdout.split('\n')) {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (match && Number(match[2]) === pgid) members.set(Number(match[1]), match[3]);
    }
    return members;
  }

  async confirmGroup(entry) {
    await entry.identityTask;
    const pgid = entry.pgid;
    if (!this.groupAlive(entry)) return null;
    const members = await this.groupMembers(pgid);
    if (!this.groupAlive(entry)) return null;
    // A recycled process group may have the same number but cannot share a known member's identity.
    if (entry.pgid !== pgid || ![...members].some(([pid, start]) => entry.members.get(pid) === start)) {
      throw new Error('无法确认进程组身份，已停止发送终止信号');
    }
    entry.members = members;
    return members;
  }

  async ownsListener(id, pids) {
    const entry = this.entries.get(id);
    if (!entry?.pgid || !pids?.length) return false;
    try {
      const members = await this.confirmGroup(entry);
      return this.entries.get(id) === entry && pids.every((pid) => members?.has(pid));
    } catch {
      return false;
    }
  }

  setReadiness(id, token, readiness, error = '') {
    const entry = this.entries.get(id);
    if (!entry || entry.token !== token || (entry.stopping && readiness !== 'failed')) return false;
    entry.readiness = readiness;
    entry.readinessError = error;
    return true;
  }

  isCurrent(id, token) {
    const entry = this.entries.get(id);
    return entry?.token === token && !entry.stopping;
  }

  async stop(id) {
    const entry = this.entries.get(id);
    if (!entry) return { stopped: false };
    if (entry.stopTask) return entry.stopTask;
    entry.stopping = true;
    entry.readiness = null;
    entry.stopTask = (async () => {
      if (!this.groupAlive(entry)) return { stopped: false };
      for (const [signal, graceMs] of [['SIGTERM', 2500], ['SIGKILL', 1000]]) {
        if (!await this.confirmGroup(entry)) return { stopped: true };
        try {
          process.kill(-entry.pgid, signal);
        } catch (err) {
          if (err.code !== 'ESRCH') throw err;
        }
        const deadline = Date.now() + graceMs;
        while (this.groupAlive(entry) && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (!entry.pgid) {
          entry.status = 'stopped';
          return { stopped: true };
        }
      }
      throw new Error('进程组尚未退出，请查看项目日志');
    })();
    try {
      return await entry.stopTask;
    } catch (err) {
      entry.stopping = false;
      throw err;
    } finally {
      entry.stopTask = null;
    }
  }

  activeIds() {
    return [...this.entries.values()].filter((entry) => this.groupAlive(entry)).map((entry) => entry.id);
  }

  async stopAll() {
    const activeIds = this.activeIds();
    if (activeIds.length === 0) return { stoppedCount: 0 };
    const results = await Promise.allSettled(activeIds.map((id) => this.stop(id)));
    const stoppedCount = results.filter((r) => r.status === 'fulfilled' && r.value?.stopped).length;
    return { stoppedCount };
  }

  getStatus(id) {
    const entry = this.entries.get(id);
    if (!entry) {
      return {
        running: false,
        status: 'stopped',
        pid: null,
        detectedUrl: '',
        detectedPort: null,
        startedAt: null,
        exitCode: null
      };
    }
    const running = !entry.stopping && (Boolean(entry.proc) || this.groupAlive(entry));
    return {
      running,
      status: running ? (entry.readiness === 'probing' ? 'starting' : 'running') : (entry.status === 'error' ? 'error' : 'stopped'),
      readiness: entry.readiness,
      readinessError: entry.readinessError,
      exit: entry.exit,
      pgid: entry.pgid,
      pid: entry.pid,
      detectedUrl: entry.detectedUrl,
      detectedPort: entry.detectedPort,
      observedPort: entry.detectedPort,
      observedUrl: entry.detectedUrl,
      watch: entry.watch,
      launchPorts: entry.launchPorts && { ...entry.launchPorts },
      configuredPorts: entry.configuredPorts && { ...entry.configuredPorts },
      startedAt: entry.startedAt,
      exitCode: entry.exitCode
    };
  }

  getLogs(id, tail = 200) {
    const entry = this.entries.get(id);
    if (!entry || !entry.logs.length) return '';
    const safeTail = Math.max(1, Math.min(5000, parseInt(tail, 10) || 200));
    return entry.logs.slice(-safeTail).join('\n');
  }
}

export const devProcessManager = new DevProcessManager();
