import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { inspectComposeFile, invalidateComposeCache, resolveComposeOverride } from './composeParser.js';
import { dumpDatabase, restoreDatabase } from './dbTransfer.js';
import { resolveDirectoryPath, shellQuoteArg } from './securityUtils.js';

export { inspectComposeFile, invalidateComposeCache, dumpDatabase, restoreDatabase };

const execFileAsync = promisify(execFile);

const EXEC_ENV = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`
};

// Helper to safely execute binary with explicit argument array (no shell interpolation)
async function runBin(file, args = [], options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: 15000,
      maxBuffer: 10 * 1024 * 1024,
      ...options,
      env: { ...EXEC_ENV, ...options.env }
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), error: null };
  } catch (error) {
    return { stdout: error.stdout?.trim() || '', stderr: error.stderr?.trim() || '', error };
  }
}

/**
 * Check if OrbStack engine is currently running and Docker socket is responsive
 */
export async function checkOrbStatus() {
  const { stdout, error } = await runBin('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (!error && stdout) {
    return { running: true, version: stdout };
  }

  // Check if OrbStack process exists even if daemon is initializing
  const { stdout: pgrepOut } = await runBin('pgrep', ['-x', 'OrbStack']);
  if (pgrepOut) {
    return { running: false, initializing: true };
  }

  return { running: false, initializing: false };
}

/**
 * Auto-healing: Silently wakes OrbStack if not running and waits for Docker socket
 */
export async function ensureOrbRunning(autoWake = true) {
  if (process.env.CI) {
    return { autoStarted: false, alreadyRunning: false, isCI: true };
  }

  const initial = await checkOrbStatus();
  if (initial.running) {
    return { autoStarted: false, alreadyRunning: true };
  }

  if (!autoWake) throw new Error('Docker 引擎未运行，请先手动启动 OrbStack');

  // Try orb CLI first if present (Apple Silicon or Intel Homebrew), otherwise launch OrbStack.app silently
  try {
    const orbBin = fs.existsSync('/opt/homebrew/bin/orb')
      ? '/opt/homebrew/bin/orb'
      : (fs.existsSync('/usr/local/bin/orb') ? '/usr/local/bin/orb' : null);
    if (orbBin) {
      await runBin(orbBin, ['start']);
    } else {
      await runBin('open', ['-g', '-a', 'OrbStack']);
    }
  } catch {
    await runBin('open', ['-g', '-a', 'OrbStack']);
  }

  // Wait for Docker socket up to 20 seconds (OrbStack starts in ~2-4s)
  const startTime = Date.now();
  while (Date.now() - startTime < 20000) {
    await new Promise((res) => setTimeout(res, 800));
    const status = await checkOrbStatus();
    if (status.running) {
      return { autoStarted: true, elapsedMs: Date.now() - startTime };
    }
  }

  throw new Error('OrbStack 引擎静默启动超时 (超过 20 秒)，请检查 OrbStack 状态');
}

/**
 * Extracts normalized container health/restart state from Docker State & Status strings.
 * @param {string} state
 * @param {string} status
 * @returns {'restarting'|'unhealthy'|'starting'|'healthy'|''}
 */
export function extractContainerHealth(state = '', status = '') {
  const s = String(state || '').toLowerCase();
  const st = String(status || '').toLowerCase();
  if (s.includes('restarting') || st.includes('restarting')) return 'restarting';
  if (st.includes('unhealthy')) return 'unhealthy';
  if (st.includes('health: starting') || st.includes('(starting)')) return 'starting';
  if (st.includes('(healthy)') || st.includes(' healthy')) return 'healthy';
  return '';
}

/**
 * Aggregates container health levels into a single project-level health status.
 * Priority: restarting > unhealthy > starting > healthy > ''
 * @param {Array<object>} containers
 * @returns {'restarting'|'unhealthy'|'starting'|'healthy'|''}
 */
export function aggregateProjectHealth(containers = []) {
  if (!Array.isArray(containers) || containers.length === 0) return '';
  let hasUnhealthy = false;
  let hasStarting = false;
  let hasHealthy = false;
  for (const c of containers) {
    const h = c?.health || extractContainerHealth(c?.state || c?.State, c?.status || c?.Status);
    if (h === 'restarting') return 'restarting';
    if (h === 'unhealthy') hasUnhealthy = true;
    else if (h === 'starting') hasStarting = true;
    else if (h === 'healthy') hasHealthy = true;
  }
  if (hasUnhealthy) return 'unhealthy';
  if (hasStarting) return 'starting';
  if (hasHealthy) return 'healthy';
  return '';
}

/**
 * List compose projects with container details and live running state
 */
export async function getProjectRuntimeStatus(composeFilePath) {
  if (!fs.existsSync(composeFilePath)) {
    return { status: 'stopped', healthStatus: '', containers: [] };
  }

  const { stdout, error } = await runBin('docker', [
    'compose',
    '-f',
    composeFilePath,
    'ps',
    '--format',
    'json'
  ]);

  if (error || !stdout) {
    return { status: 'stopped', healthStatus: '', containers: [] };
  }

  try {
    let containers = [];
    if (stdout.startsWith('[')) {
      containers = JSON.parse(stdout);
    } else {
      containers = stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    }

    const mappedContainers = containers.map((c) => {
      const state = c.State || 'unknown';
      const status = c.Status || '';
      return {
        name: c.Name || c.Service || 'container',
        service: c.Service || c.Name,
        state,
        status,
        health: extractContainerHealth(state, status),
        ports: c.Publishers ? c.Publishers.map((p) => `${p.PublishedPort}->${p.TargetPort}`).join(', ') : ''
      };
    });
    const isRunning = mappedContainers.some(
      (c) => (c.state || c.status || '').toLowerCase().includes('running') || (c.state || '').toLowerCase().includes('restarting')
    );
    return {
      status: isRunning ? 'running' : 'stopped',
      healthStatus: aggregateProjectHealth(mappedContainers),
      containers: mappedContainers
    };
  } catch {
    return { status: 'stopped', healthStatus: '', containers: [] };
  }
}

/**
 * Batch queries runtime status for multiple projects via a single `docker ps -a`.
 * Indexes by resolved compose path, declared compose project name, and unique folder name.
 * @param {string[]} composeFilePaths
 */
export async function getBatchProjectsRuntimeStatus(composeFilePaths = []) {
  if (!Array.isArray(composeFilePaths) || composeFilePaths.length === 0) {
    return {};
  }

  const result = {};
  for (const fp of composeFilePaths) {
    result[fp] = { status: 'stopped', healthStatus: '', containers: [] };
  }

  try {
    const { stdout, error } = await runBin('docker', ['ps', '-a', '--format', 'json']);
    if (!error && !stdout) return result;
    if (error) {
      for (const fp of composeFilePaths) {
        result[fp] = await getProjectRuntimeStatus(fp);
      }
      return result;
    }

    let rawContainers = [];
    if (stdout.startsWith('[')) {
      rawContainers = JSON.parse(stdout);
    } else {
      rawContainers = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    }

    const pathLookup = new Map();
    const projectNameCounts = new Map();
    const folderNameCounts = new Map();
    const projectMetaList = [];

    for (const fp of composeFilePaths) {
      if (!fp) continue;
      const resolved = path.resolve(fp);
      pathLookup.set(resolved, fp);

      const folderName = path.basename(path.dirname(fp)).toLowerCase();
      folderNameCounts.set(folderName, (folderNameCounts.get(folderName) || 0) + 1);

      const inspected = inspectComposeFile(fp);
      const projName = (inspected.orbProjectName || '').toLowerCase();
      if (projName) {
        projectNameCounts.set(projName, (projectNameCounts.get(projName) || 0) + 1);
      }
      projectMetaList.push({ fp, folderName, projName });
    }

    for (const meta of projectMetaList) {
      if (meta.projName && projectNameCounts.get(meta.projName) === 1) {
        pathLookup.set(`proj:${meta.projName}`, meta.fp);
      }
      if (meta.folderName && folderNameCounts.get(meta.folderName) === 1) {
        pathLookup.set(`folder:${meta.folderName}`, meta.fp);
      }
    }

    for (const c of rawContainers) {
      let labelsObj = {};
      if (c.Labels) {
        if (typeof c.Labels === 'object' && !Array.isArray(c.Labels)) {
          labelsObj = c.Labels;
        } else if (typeof c.Labels === 'string') {
          c.Labels.split(',').forEach((pair) => {
            const idx = pair.indexOf('=');
            if (idx > 0) {
              labelsObj[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
            }
          });
        }
      }

      const configFiles = labelsObj['com.docker.compose.project.config_files'] || '';
      const composeProject = (labelsObj['com.docker.compose.project'] || '').toLowerCase();
      const composeService = labelsObj['com.docker.compose.service'] || '';

      let matchedFilePath = null;
      if (configFiles) {
        for (const fileCandidate of configFiles.split(',')) {
          const resolved = path.resolve(fileCandidate.trim());
          if (pathLookup.has(resolved)) {
            matchedFilePath = pathLookup.get(resolved);
            break;
          }
        }
      }

      if (!matchedFilePath && composeProject) {
        if (pathLookup.has(`proj:${composeProject}`)) {
          matchedFilePath = pathLookup.get(`proj:${composeProject}`);
        } else if (pathLookup.has(`folder:${composeProject}`)) {
          matchedFilePath = pathLookup.get(`folder:${composeProject}`);
        }
      }

      if (matchedFilePath && result[matchedFilePath]) {
        const stateStr = (c.State || c.Status || '').toLowerCase();
        const isRunning = stateStr.includes('running') || stateStr.startsWith('up') || stateStr.includes('restarting');
        const state = c.State || (isRunning ? 'running' : 'exited');
        const status = c.Status || '';
        const containerInfo = {
          name: c.Names || c.Name || c.ID || 'container',
          service: composeService || c.Names || 'container',
          state,
          status,
          health: extractContainerHealth(state, status),
          ports: c.Ports || (c.Publishers ? c.Publishers.map((p) => `${p.PublishedPort}->${p.TargetPort}`).join(', ') : '')
        };
        result[matchedFilePath].containers.push(containerInfo);
        if (isRunning) {
          result[matchedFilePath].status = 'running';
        }
      }
    }

    for (const fp of composeFilePaths) {
      if (result[fp]?.containers?.length > 0) {
        result[fp].healthStatus = aggregateProjectHealth(result[fp].containers);
      }
    }

    return result;
  } catch {
    for (const fp of composeFilePaths) {
      result[fp] = await getProjectRuntimeStatus(fp);
    }
    return result;
  }
}

/**
 * Builds base `docker compose -f ...` args including an optional dev override file.
 */
export function buildComposeArgs(composeFilePath, overrideFile = '') {
  const args = ['compose', '-f', composeFilePath];
  const resolved = resolveComposeOverride(composeFilePath, overrideFile);
  if (resolved) args.push('-f', resolved);
  return args;
}

export function buildComposeWatchCommand(composeFilePath, overrideFile) {
  return `docker ${[...buildComposeArgs(composeFilePath, overrideFile), 'up', '--watch'].map(shellQuoteArg).join(' ')}`;
}

/**
 * Start a compose project
 */
export async function startProject(composeFilePath, options = {}) {
  const dir = path.dirname(composeFilePath);
  const baseArgs = buildComposeArgs(composeFilePath, options?.overrideFile || '');
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...baseArgs, 'up', '-d'],
    { cwd: dir, timeout: 60000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, stdout };
}

/**
 * Stop a compose project
 */
export async function stopProject(composeFilePath, options = {}) {
  const dir = path.dirname(composeFilePath);
  const baseArgs = buildComposeArgs(composeFilePath, options?.overrideFile || '');
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...baseArgs, 'stop'],
    { cwd: dir, timeout: 30000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, stdout };
}

/**
 * Restart a compose project
 */
export async function restartProject(composeFilePath, options = {}) {
  const dir = path.dirname(composeFilePath);
  const baseArgs = buildComposeArgs(composeFilePath, options?.overrideFile || '');
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...baseArgs, ...(options.forceRecreate || Object.keys(options.extraEnv || {}).length ? ['up', '-d', '--force-recreate'] : ['restart'])],
    { cwd: dir, timeout: 45000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, stdout };
}

/**
 * Start a specific microservice inside a compose project
 */
export async function startService(composeFilePath, serviceName, autoWake = true, options = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  if (!serviceName || typeof serviceName !== 'string') {
    throw new Error('服务名不能为空');
  }
  const cleanSvc = serviceName.trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanSvc) {
    throw new Error('无效的服务名');
  }
  if (typeof autoWake === 'object' && autoWake !== null) {
    options = autoWake;
    autoWake = options.autoWake ?? true;
  }
  await ensureOrbRunning(autoWake);
  const dir = path.dirname(composeFilePath);
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...buildComposeArgs(composeFilePath, options.overrideFile), 'up', '-d', cleanSvc],
    { cwd: dir, timeout: 60000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, service: cleanSvc, stdout };
}

/**
 * Stop a specific microservice inside a compose project
 */
export async function stopService(composeFilePath, serviceName, options = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  if (!serviceName || typeof serviceName !== 'string') {
    throw new Error('服务名不能为空');
  }
  const dir = path.dirname(composeFilePath);
  const cleanSvc = serviceName.trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanSvc) {
    throw new Error('无效的服务名');
  }
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...buildComposeArgs(composeFilePath, options.overrideFile), 'stop', cleanSvc],
    { cwd: dir, timeout: 30000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, service: cleanSvc, stdout };
}

/**
 * Restart a specific microservice inside a compose project
 */
export async function restartService(composeFilePath, serviceName, autoWake = true, options = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  if (!serviceName || typeof serviceName !== 'string') {
    throw new Error('服务名不能为空');
  }
  const cleanSvc = serviceName.trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanSvc) {
    throw new Error('无效的服务名');
  }
  if (typeof autoWake === 'object' && autoWake !== null) {
    options = autoWake;
    autoWake = options.autoWake ?? true;
  }
  await ensureOrbRunning(autoWake);
  const dir = path.dirname(composeFilePath);
  const { stdout, stderr, error } = await runBin(
    'docker',
    [...buildComposeArgs(composeFilePath, options.overrideFile), ...(options.forceRecreate || Object.keys(options.extraEnv || {}).length ? ['up', '-d', '--force-recreate'] : ['restart']), cleanSvc],
    { cwd: dir, timeout: 45000, env: options.extraEnv }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, service: cleanSvc, stdout };
}

const middlewareOperations = new Map();

async function withMiddlewareOperation(project, operation) {
  const previous = middlewareOperations.get(project) || Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  middlewareOperations.set(project, next);
  try {
    return await next;
  } finally {
    if (middlewareOperations.get(project) === next) middlewareOperations.delete(project);
  }
}

async function composeOutput(file, overrideFile, args, extraEnv) {
  const { stdout, stderr, error } = await runBin(
    'docker', [...buildComposeArgs(file, overrideFile), ...args],
    { cwd: path.dirname(file), timeout: 5000, env: extraEnv }
  );
  if (error) throw new Error(stderr || stdout || error.message);
  return stdout;
}

async function composeContainers(file, overrideFile, args, extraEnv) {
  const stdout = await composeOutput(file, overrideFile, ['ps', '--format', 'json', ...args], extraEnv);
  if (!stdout) return [];
  return stdout.startsWith('[') ? JSON.parse(stdout) : stdout.split('\n').map((line) => JSON.parse(line));
}

export async function composeRunningPublications(file, overrideFile, extraEnv) {
  const containers = await composeContainers(file, overrideFile, ['--status', 'running', '--orphans=false'], extraEnv);
  const services = Object.create(null);
  for (const container of containers) {
    if (container.State !== 'running' || !container.Service) continue;
    const ports = services[container.Service] ||= [];
    for (const item of container.Publishers || []) {
      if (!item.PublishedPort) continue;
      ports.push({ host: item.PublishedPort, container: item.TargetPort, hostIp: item.URL, protocol: item.Protocol });
    }
  }
  return services;
}

export async function composePublishesEndpoint(file, overrideFile, { host, port, serviceName }, extraEnv) {
  const containers = await composeContainers(file, overrideFile, ['--status', 'running', '--orphans=false'], extraEnv);
  const addresses = host === 'localhost' ? ['127.0.0.1', '::1'] : [host.replace(/^\[|\]$/g, '')];
  return containers.some((container) =>
    isContainerForReadiness(container) && (!serviceName || container.Service === serviceName) &&
    container.Publishers?.some((item) =>
      item.Protocol === 'tcp' && item.PublishedPort === port &&
      (item.URL === '0.0.0.0' && addresses.includes('127.0.0.1') ||
        item.URL === '::' && addresses.includes('::1') || addresses.includes(item.URL))
    )
  );
}

function isContainerForReadiness(container) {
  return container.State === 'running' && (!container.Health || container.Health === 'healthy');
}

async function inspectContainer(id) {
  const { stdout, stderr, error } = await runBin('docker', ['inspect', '--type', 'container', id], { timeout: 5000 });
  if (error && /no such (object|container)/i.test(stderr)) return null;
  if (error) throw new Error(stderr || stdout || error.message);
  return JSON.parse(stdout)[0];
}

async function stopOwnedContainers(project, owned) {
  for (const { id, startedAt } of owned) {
    const current = await inspectContainer(id);
    if (current?.State.Running && current.State.StartedAt === startedAt &&
        current.Config.Labels?.['com.docker.compose.project'] === project) {
      const { stdout, stderr, error } = await runBin('docker', ['stop', id], { timeout: 30000 });
      if (error) throw new Error(stderr || stdout || error.message);
    }
  }
}

export async function stopMiddlewareServices(project, owned) {
  return withMiddlewareOperation(project, () => stopOwnedContainers(project, owned));
}

export async function startMiddlewareServices(composeFilePath, middlewareNames = [], { overrideFile, trackStarted = false } = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  const dir = path.dirname(composeFilePath);

  let targetServices = [];
  if (Array.isArray(middlewareNames) && middlewareNames.length > 0) {
    targetServices = middlewareNames;
  } else {
    const inspected = inspectComposeFile(composeFilePath, { overrideFile });
    if (inspected.databases && inspected.databases.length > 0) {
      targetServices = inspected.databases.map((d) => d.service);
    } else {
      const mwKeywords = ['db', 'database', 'mysql', 'postgres', 'redis', 'mongo', 'mariadb', 'rabbitmq', 'kafka', 'minio'];
      targetServices = inspected.serviceNames.filter((name) =>
        mwKeywords.some((kw) => name.toLowerCase().includes(kw))
      );
    }
  }

  if (targetServices.length === 0) {
    throw new Error('未检测到可用的数据库或缓存等中间件微服务');
  }

  const cleanServices = targetServices
    .map((s) => s.trim().replace(/[^a-zA-Z0-9_.-]/g, ''))
    .filter(Boolean);

  if (cleanServices.length === 0) {
    throw new Error('未检测到有效的中间件微服务名');
  }

  const baseArgs = buildComposeArgs(composeFilePath, overrideFile);
  const start = async (preserveExisting = false) => runBin(
    'docker', [...baseArgs, 'up', '-d', ...(preserveExisting ? ['--no-recreate'] : []), ...cleanServices],
    { cwd: dir, timeout: 60000 }
  );
  if (!trackStarted) {
    const { stdout, stderr, error } = await start();
    if (error) throw new Error(stderr || stdout || error.message);
    return { success: true, startedServices: cleanServices, stdout };
  }

  const config = JSON.parse(await composeOutput(composeFilePath, overrideFile, ['config', '--format', 'json']));
  const project = config.name;
  if (!project) throw new Error('无法确定 Compose 项目名称');
  const targets = new Set(cleanServices);
  for (const service of targets) {
    for (const dependency of Object.keys(config.services?.[service]?.depends_on || {})) targets.add(dependency);
  }

  return withMiddlewareOperation(project, async () => {
    const running = () => composeContainers(composeFilePath, overrideFile, ['--status', 'running', '--orphans=false']);
    const previous = new Set((await running()).map(({ ID }) => ID));
    const { stdout, stderr, error } = await start(true);
    const ownedContainers = [];
    for (const { ID, Service } of await running()) {
      if (!targets.has(Service) || previous.has(ID)) continue;
      const current = await inspectContainer(ID);
      if (current?.State.Running && current.Config.Labels?.['com.docker.compose.project'] === project) {
        ownedContainers.push({ id: current.Id, startedAt: current.State.StartedAt });
      }
    }
    if (error) {
      try {
        await stopOwnedContainers(project, ownedContainers);
      } catch (rollbackError) {
        throw new Error(`${stderr || stdout || error.message}（中间件回滚失败：${rollbackError.message}）`);
      }
      throw new Error(stderr || stdout || error.message);
    }
    return { success: true, startedServices: cleanServices, project, ownedContainers, stdout };
  });
}

/**
 * Streamingly rebuilds and starts a compose project (`docker compose up -d --build`)
 * without hitting short execFile timeouts on large builds.
 */
export async function rebuildProjectStream(composeFilePath, { overrideFile = '', onLog = null, extraEnv } = {}) {
  const dir = path.dirname(composeFilePath);
  const baseArgs = buildComposeArgs(composeFilePath, overrideFile);
  const args = [...baseArgs, 'up', '-d', '--build'];

  return await new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      cwd: dir,
      env: { ...EXEC_ENV, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const tailLines = [];
    const pushChunk = (chunk) => {
      const str = chunk.toString();
      if (typeof onLog === 'function') {
        try {
          onLog(str);
        } catch {}
      }
      const lines = str.split('\n').filter(Boolean);
      tailLines.push(...lines);
      if (tailLines.length > 40) {
        tailLines.splice(0, tailLines.length - 40);
      }
    };

    const timeoutTimer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {}
      reject(new Error('镜像构建超时（超过 10 分钟）'));
    }, 600000);

    if (child.stdout) child.stdout.on('data', pushChunk);
    if (child.stderr) child.stderr.on('data', pushChunk);

    child.on('error', (err) => {
      clearTimeout(timeoutTimer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timeoutTimer);
      if (code === 0) {
        resolve({ success: true, stdout: tailLines.join('\n') });
      } else {
        reject(new Error(tailLines.slice(-10).join('\n') || `构建进程异常退出 (exit ${code})`));
      }
    });
  });
}

/**
 * Rebuild and up compose project (docker compose up -d --build)
 */
export async function rebuildProject(composeFilePath, options = {}) {
  return await rebuildProjectStream(composeFilePath, options);
}

/**
 * Pull latest images for compose project (docker compose pull)
 */
export async function pullProject(composeFilePath) {
  await ensureOrbRunning();
  const dir = path.dirname(composeFilePath);
  const { stdout, stderr, error } = await runBin(
    'docker',
    ['compose', '-f', composeFilePath, 'pull'],
    { cwd: dir, timeout: 90000 }
  );

  if (error) {
    throw new Error(stderr || stdout || error.message);
  }

  return { success: true, stdout };
}

/**
 * Reset volumes and recreate containers (docker compose down -v && up -d)
 */
export async function resetProjectVolumes(composeFilePath, options = {}) {
  await ensureOrbRunning();
  const dir = path.dirname(composeFilePath);
  const { stdout: downOut, stderr: downErr, error: downError } = await runBin(
    'docker',
    [...buildComposeArgs(composeFilePath, options.overrideFile), 'down', '-v'],
    { cwd: dir, timeout: 30000, env: options.extraEnv }
  );

  if (downError) {
    throw new Error(downErr || downOut || downError.message);
  }

  const { stdout: upOut, stderr: upErr, error: upError } = await runBin(
    'docker',
    [...buildComposeArgs(composeFilePath, options.overrideFile), 'up', '-d'],
    { cwd: dir, timeout: 45000, env: options.extraEnv }
  );

  if (upError) {
    throw new Error(upErr || upOut || upError.message);
  }

  return { success: true, stdout: `${downOut}\n${upOut}` };
}

/**
 * Fetch recent container stdout/stderr logs from docker compose
 */
export async function getProjectLogs(composeFilePath, tail = 120, serviceName = '') {
  if (!fs.existsSync(composeFilePath)) {
    return { success: false, logs: '未找到 docker-compose.yml 配置文件' };
  }

  const dir = path.dirname(composeFilePath);
  const safeTail = Math.max(1, Math.min(5000, parseInt(tail, 10) || 120));
  const cleanSvc = (serviceName || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
  const args = ['compose', '-f', composeFilePath, 'logs', '--tail', String(safeTail), '--no-color'];
  if (cleanSvc) {
    args.push(cleanSvc);
  }
  const { stdout, stderr, error } = await runBin('docker', args, { cwd: dir, timeout: 8000 });

  if (error && !stdout && !stderr) {
    return { success: false, logs: `获取容器日志失败: ${error.message || stderr}` };
  }

  return {
    success: true,
    logs: stdout || stderr || '容器暂无控制台日志输出'
  };
}

/**
 * Read .env file from project directory with multi-file discovery
 */
export async function getProjectEnv(composeFilePath, requestedFileName) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    return { exists: false, content: '', availableFiles: [] };
  }
  const dir = resolveDirectoryPath(composeFilePath);
  let availableFiles = [];
  try {
    const all = fs.readdirSync(dir);
    availableFiles = all.filter((f) => f === '.env' || f.startsWith('.env.'));
  } catch {
    availableFiles = [];
  }
  if (!availableFiles.includes('.env')) {
    availableFiles.unshift('.env');
  }

  const activeName = requestedFileName && availableFiles.includes(requestedFileName)
    ? requestedFileName
    : (availableFiles.find((f) => fs.existsSync(path.join(dir, f))) || '.env');

  const p = path.join(dir, activeName);
  const exists = fs.existsSync(p);
  let content = '';
  if (exists) {
    try {
      content = fs.readFileSync(p, 'utf8');
    } catch (err) {
      return { exists: false, error: err.message, availableFiles, fileName: activeName };
    }
  }
  return { exists, fileName: activeName, filePath: p, content, availableFiles, dir };
}

const gitInfoCache = new Map();
const GIT_CACHE_TTL_MS = 30000;

export function invalidateGitInfoCache(composeFilePath) {
  if (!composeFilePath) {
    gitInfoCache.clear();
    return;
  }
  gitInfoCache.delete(composeFilePath);
}

/**
 * Detect Git branch and uncommitted changes for a project directory (30s TTL cache)
 */
export async function getProjectGitInfo(composeFilePath, { force = false } = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    return { branch: '', dirty: false };
  }

  const cached = gitInfoCache.get(composeFilePath);
  if (!force && cached && Date.now() - cached.ts < GIT_CACHE_TTL_MS) {
    return cached.data;
  }

  const dir = resolveDirectoryPath(composeFilePath);
  let gitDir = null;
  let curr = dir;
  for (let i = 0; i < 3; i++) {
    if (fs.existsSync(path.join(curr, '.git'))) {
      gitDir = curr;
      break;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  if (!gitDir) {
    const empty = { branch: '', dirty: false };
    gitInfoCache.set(composeFilePath, { ts: Date.now(), data: empty });
    return empty;
  }

  try {
    const { stdout: branchOut, error: branchErr } = await runBin('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: gitDir,
      timeout: 3000
    });
    if (branchErr || !branchOut) {
      const empty = { branch: '', dirty: false };
      gitInfoCache.set(composeFilePath, { ts: Date.now(), data: empty });
      return empty;
    }
    const branch = branchOut.trim();

    const { stdout: statusOut } = await runBin('git', ['status', '--porcelain'], {
      cwd: gitDir,
      timeout: 3000
    });
    const dirty = Boolean(statusOut && statusOut.trim().length > 0);

    const data = { branch, dirty };
    gitInfoCache.set(composeFilePath, { ts: Date.now(), data });
    return data;
  } catch {
    return { branch: '', dirty: false };
  }
}

/**
 * Save .env file in project directory with path traversal protection and cache invalidation
 * @param {string} composeFilePath
 * @param {string} content
 * @param {string} [fileName='.env']
 */
export async function saveProjectEnv(composeFilePath, content, fileName = '.env') {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    throw new Error('未找到项目配置文件');
  }
  const safeName = path.basename(fileName || '.env');
  if (!safeName.startsWith('.env')) {
    throw new Error('配置文件名必须以 .env 开头');
  }
  const dir = resolveDirectoryPath(composeFilePath);
  const target = path.join(dir, safeName);
  fs.writeFileSync(target, content, 'utf8');
  invalidateComposeCache(composeFilePath);
  return { success: true, filePath: target, fileName: safeName };
}

/**
 * Stop all running containers concurrently to sleep and release memory
 */
export async function sleepAllProjects(projects, manager) {
  const byPath = new Map(projects.filter((p) => p.composePath).map((p) => [p.composePath, p]));
  const runtime = await getBatchProjectsRuntimeStatus([...byPath.keys()]);
  const tasks = [];
  for (const [file, project] of byPath) {
    if (runtime[file]?.status === 'running') {
      tasks.push({ id: project.id, stop: () => stopProject(file, { overrideFile: project.composeOverride }) });
    }
  }
  for (const id of manager.activeIds()) {
    tasks.push({ id, stop: () => manager.stop(id) });
  }
  const results = await Promise.allSettled(tasks.map((task) => task.stop()));
  const ids = new Set(tasks.map((task) => task.id));
  const failed = new Set();
  results.forEach((result, index) => {
    if (result.status === 'rejected' || result.value?.stopped === false) failed.add(tasks[index].id);
  });
  return { stoppedCount: ids.size - failed.size, failedCount: failed.size };
}

/**
 * One-click prune of unused images and build caches
 */
export async function pruneSystem() {
  await ensureOrbRunning();
  const { stdout, error } = await runBin('docker', ['system', 'prune', '-f'], { timeout: 60000 });
  if (error) {
    throw new Error('清理未用缓存失败: ' + error.message);
  }
  return { success: true, output: stdout };
}

/**
 * Parses `docker system df --format json` output into normalized resource rows.
 * @param {string} stdout
 */
export function parseDockerDiskUsage(stdout = '') {
  const raw = String(stdout || '').trim();
  if (!raw) return [];

  let entries = [];
  if (raw.startsWith('[')) {
    try {
      entries = JSON.parse(raw);
    } catch {
      entries = [];
    }
  } else {
    entries = raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  const labelMap = {
    Images: { key: 'images', label: 'Docker 镜像', desc: '未被引用的悬空/孤立镜像' },
    Containers: { key: 'containers', label: '已停止容器', desc: '已退出但尚未删除的容器实例' },
    'Local Volumes': { key: 'volumes', label: '本地数据卷', desc: '未被任何容器挂载的持久化数据卷（谨慎清理）' },
    'Build Cache': { key: 'buildCache', label: '构建缓存', desc: 'docker build / compose build 遗留缓存层' }
  };

  return entries.map((item) => {
    const rawType = item.Type || item.type || 'Other';
    const meta = labelMap[rawType] || { key: rawType.toLowerCase(), label: rawType, desc: '' };
    const reclaimStr = String(item.Reclaimable || item.reclaimable || '0B');
    const pctMatch = reclaimStr.match(/\((\d+)%\)/);
    return {
      key: meta.key,
      type: rawType,
      label: meta.label,
      desc: meta.desc,
      totalCount: Number(item.TotalCount ?? item.totalCount ?? 0),
      active: Number(item.Active ?? item.active ?? 0),
      size: String(item.Size || item.size || '0B'),
      reclaimable: reclaimStr.replace(/\s*\([^)]*\)/, '').trim() || '0B',
      reclaimablePercent: pctMatch ? parseInt(pctMatch[1], 10) : 0
    };
  });
}

/**
 * Queries Docker disk usage breakdown (`docker system df --format json`).
 */
export async function getDockerDiskUsage() {
  const orb = await checkOrbStatus();
  if (!orb.running) {
    return { success: false, offline: true, items: [], error: 'OrbStack / Docker 引擎未运行' };
  }
  const { stdout, stderr, error } = await runBin('docker', ['system', 'df', '--format', 'json'], { timeout: 15000 });
  if (error) {
    return { success: false, items: [], error: stderr || error.message };
  }
  return { success: true, items: parseDockerDiskUsage(stdout) };
}

/**
 * Selectively prunes Docker resource categories chosen by the user.
 */
export async function pruneDockerResources({
  containers = false,
  images = true,
  buildCache = true,
  volumes = false
} = {}) {
  await ensureOrbRunning();
  const tasks = [];
  if (containers) tasks.push({ label: '已停止容器', args: ['container', 'prune', '-f'] });
  if (images) tasks.push({ label: '未使用镜像', args: ['image', 'prune', '-f'] });
  if (buildCache) tasks.push({ label: '构建缓存', args: ['builder', 'prune', '-f'] });
  if (volumes) tasks.push({ label: '孤立数据卷', args: ['volume', 'prune', '-f'] });

  if (tasks.length === 0) {
    return { success: false, error: '请至少选择一项需要清理的资源' };
  }

  const outputs = [];
  const reclaimedLines = [];
  for (const t of tasks) {
    const { stdout, stderr, error } = await runBin('docker', t.args, { timeout: 60000 });
    if (error) {
      outputs.push(`${t.label}: 失败 (${stderr || error.message})`);
    } else {
      const reclaimedMatch = stdout.match(/Total reclaimed space:\s*([^\n]+)/i);
      const summary = reclaimedMatch ? reclaimedMatch[1].trim() : '完成';
      reclaimedLines.push(`${t.label}: ${summary}`);
      outputs.push(`${t.label}: ${summary}`);
    }
  }
  statsCache = null;
  return {
    success: true,
    summary: reclaimedLines.join(' · '),
    output: outputs.join('\n')
  };
}

/**
 * Reads raw docker-compose.yml content for read-only inspection in DevOps drawer.
 */
export async function getComposeContent(composeFilePath) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    return { exists: false, content: '', filePath: composeFilePath || '' };
  }
  try {
    const content = fs.readFileSync(composeFilePath, 'utf8');
    return { exists: true, content, filePath: composeFilePath };
  } catch (err) {
    return { exists: false, content: '', filePath: composeFilePath, error: err.message };
  }
}

function parseMemUsageMB(memStr) {
  if (!memStr) return 0;
  const s = memStr.trim();
  const val = parseFloat(s) || 0;
  if (s.endsWith('GiB') || s.endsWith('GB')) {
    return val * 1024;
  }
  if (s.endsWith('MiB') || s.endsWith('MB')) {
    return val;
  }
  if (s.endsWith('kiB') || s.endsWith('KiB') || s.endsWith('kB')) {
    return val / 1024;
  }
  return 0;
}

let statsCache = null;
let statsInFlight = null;

async function sampleAllContainerStats({ ttlMs = 8000, force = false } = {}) {
  if (!force && statsCache && Date.now() - statsCache.ts < ttlMs) {
    return statsCache.data;
  }
  if (statsInFlight) {
    return statsInFlight;
  }

  statsInFlight = (async () => {
    const orb = await checkOrbStatus();
    if (!orb.running) {
      const offline = { running: false, containers: [], totalMemMB: 0 };
      statsCache = { ts: Date.now(), data: offline };
      return offline;
    }

    const { stdout } = await runBin('docker', [
      'stats',
      '--no-stream',
      '--format',
      '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'
    ]);

    const containers = [];
    let totalMemMB = 0;

    if (stdout) {
      for (const line of stdout.split('\n').filter(Boolean)) {
        const parts = line.split('\t');
        if (parts.length >= 3) {
          const name = parts[0].trim();
          const cpu = parts[1].trim();
          const mem = parts[2].split('/')[0]?.trim() || '';
          const memMB = parseMemUsageMB(mem);
          totalMemMB += memMB;
          containers.push({
            name,
            cpu,
            cpuNum: parseFloat(cpu.replace('%', '')) || 0,
            mem,
            memMB
          });
        }
      }
    }

    const payload = {
      running: true,
      containers,
      totalMemMB: Math.round(totalMemMB)
    };
    statsCache = { ts: Date.now(), data: payload };
    return payload;
  })().finally(() => {
    statsInFlight = null;
  });

  return statsInFlight;
}

/**
 * Get total container count and memory consumption (cached & deduplicated)
 */
export async function getStats({ force = false } = {}) {
  const sample = await sampleAllContainerStats({ force });
  if (!sample.running) {
    return { running: false, containerCount: 0, memoryMB: 0 };
  }
  return {
    running: true,
    containerCount: sample.containers.length,
    memoryMB: sample.totalMemMB
  };
}

/**
 * Get real-time CPU & memory consumption for a specific compose project
 */
export async function getProjectResourceUsage(composeFilePath) {
  if (!fs.existsSync(composeFilePath)) {
    return { running: false, totalCpu: '0%', totalMemMB: 0, containerStats: [] };
  }

  const runtime = await getProjectRuntimeStatus(composeFilePath);
  if (runtime.status !== 'running' || runtime.containers.length === 0) {
    return { running: false, totalCpu: '0%', totalMemMB: 0, containerStats: [] };
  }

  const containerNames = runtime.containers.map((c) => c.name);
  const sample = await sampleAllContainerStats({ ttlMs: 4000 });
  if (!sample.running || sample.containers.length === 0) {
    return { running: true, totalCpu: '0%', totalMemMB: 0, containerStats: [] };
  }

  let totalCpu = 0;
  let totalMemMB = 0;
  const containerStats = [];

  for (const item of sample.containers) {
    const matched = containerNames.some(
      (cName) => cName === item.name || item.name.includes(cName) || cName.includes(item.name)
    );
    if (matched) {
      totalCpu += item.cpuNum;
      totalMemMB += item.memMB;
      containerStats.push({
        name: item.name,
        cpu: item.cpu,
        mem: item.mem
      });
    }
  }

  return {
    running: true,
    totalCpu: totalCpu.toFixed(1) + '%',
    totalMemMB: Math.round(totalMemMB),
    containerStats
  };
}

/**
 * Query OrbStack directly for all registered and deployed Compose projects
 */
export async function getOrbStackDeployedProjects(autoWake = true) {
  try {
    await ensureOrbRunning(autoWake);
  } catch {
    return [];
  }
  const { stdout, error } = await runBin('docker', ['compose', 'ls', '--all', '--format', 'json']);
  if (error || !stdout) {
    return [];
  }

  try {
    let list = [];
    if (stdout.startsWith('[')) {
      list = JSON.parse(stdout);
    } else {
      list = stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    }

    return list.map((item) => {
      const name = item.Name || 'Unnamed';
      const composePath = (item.ConfigFiles || '').split(',')[0].trim();
      const isRunning = (item.Status || '').toLowerCase().includes('running');
      const inspected = inspectComposeFile(composePath);

      return {
        id: name.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
        name: name,
        composePath,
        status: isRunning ? 'running' : 'stopped',
        rawStatus: item.Status || 'exited',
        tech: inspected.tech,
        frontendPort: inspected.frontendPort || inspected.hostPorts[0] || 8080,
        frontendUrl: inspected.defaultUrl,
        services: inspected.serviceNames,
        description: `OrbStack 部署项目 (${inspected.tech})`
      };
    });
  } catch {
    return [];
  }
}
