import fs from 'node:fs';
import path from 'node:path';
import { commandRoles, getEffectiveBindings } from '../../shared/portConflictPlanner.js';
import { commitPortPatches, planPortFileUpdate, portField, portRoles, resolvePortWritebackTargets, withProjectSyncLock } from './portFileSync.js';
import { inspectComposeFile, invalidateComposeCache } from './composeParser.js';
import { invalidatePortCache } from './portDetector.js';
import { detectLocalProject } from './projectDetector.js';
import { buildComposeLaunchPlan, planLocalLaunch } from './portOverride.js';
import { PORT_WRITEBACK_COMMIT, projectPortUrl, validatePorts } from './store.js';

export function inspectProjectCompose(project) {
  return project.composePath && fs.existsSync(project.composePath)
    ? inspectComposeFile(project.composePath, { overrideFile: project.composeOverride }) : null;
}

export function composeOptions(project) {
  const { composePlan: plan } = inspectProjectPorts({ ...project, launchMode: 'docker' });
  return { overrideFile: plan.overrideFile, extraEnv: plan.env };
}

export function inspectProjectPorts(project, local, inspected) {
  const projectDir = project.projectDir || (project.composePath ? path.dirname(project.composePath) : '');
  const mode = project.projectType === 'app' || project.kind && project.kind !== 'service' ? 'app' :
    project.launchMode || (project.composePath ? 'docker' : 'local');
  const docker = mode === 'docker' || mode === 'docker-watch';
  local ??= projectDir && fs.existsSync(projectDir) ? detectLocalProject(projectDir) : {};
  inspected ??= inspectProjectCompose(project);
  const hasLocal = Boolean(local.projectDir && fs.existsSync(local.projectDir));
  const devCommand = project.devCommand?.trim() || local.devCommand || '';
  const runtimeLocalSupport = planLocalLaunch({ ...project, projectDir, devCommand }, local).localOverrideSupport;
  const context = { mode, projectDir, devCommand, composePath: project.composePath, overrideFile: project.composeOverride,
    composeInspected: inspected, localDetected: local, localOverrideSupport: runtimeLocalSupport };
  const portWriteback = resolvePortWritebackTargets(context);
  const rolePresence = presenceFor(docker, local, inspected, devCommand, portWriteback);
  const portRolesPresent = Object.fromEntries(portRoles.map(role => [role, rolePresence[role] !== 'absent']));
  const staleInvalidOverrides = Object.fromEntries(portRoles.filter(role => !portRolesPresent[role] && project[portField(role, 'custom')] != null)
    .map(role => [role, project[portField(role, 'custom')]]));
  const detectedFrontendPort = docker && inspected ? inspected.frontendPort : portWriteback.frontend.target?.currentPort ?? (hasLocal ? local.detectedFrontendPort : project.detectedFrontendPort);
  const detectedBackendPort = docker && inspected ? inspected.backendPort : portWriteback.backend.target?.currentPort ?? (hasLocal ? local.detectedBackendPort : project.detectedBackendPort);
  const portSources = docker && inspected ? Object.fromEntries(['frontend', 'backend'].filter((role) => inspected[`${role}ServiceName`]).map((role) => [role, `${path.basename(project.composePath)} (${inspected[`${role}ServiceName`]})`])) : local.portSources || {};
  const portConfidence = docker && inspected ? {
    frontend: inspected.frontendPort == null ? 'none' : 'explicit', backend: inspected.backendPort == null ? 'none' : 'explicit'
  } : local.portConfidence || { frontend: 'none', backend: 'none' };
  const legacyFrontend = (docker && inspected && inspected.frontendPort == null) || (!docker && local.backendDir && !local.frontendDir) ? null : project.frontendPort;
  const legacyBackend = docker && inspected && inspected.backendPort == null ? null : project.backendPort;
  const effective = role => rolePresence[role] === 'absent' ? null : portWriteback[role].target?.currentPort ??
    project[portField(role, 'custom')] ?? (role === 'frontend' ? detectedFrontendPort ?? legacyFrontend : detectedBackendPort ?? legacyBackend) ?? null;
  let frontendPort = effective('frontend');
  let backendPort = effective('backend');
  const launchDetection = { ...(hasLocal ? local : {}), detectedFrontendPort, detectedBackendPort };
  const localPlan = planLocalLaunch({ ...project, rolePresence: docker ? undefined : rolePresence, projectDir, frontendPort: legacyFrontend, backendPort: legacyBackend, devCommand }, launchDetection, docker ? {} : portWriteback);
  // Preserve existing runtime overrides on variable-driven Compose projects until
  // the first successful managed write; afterwards the file is authoritative.
  const composePortSupport = { ...inspected?.composePortSupport };
  const composeRuntimeOverrides = {};
  const composeTargets = docker ? portWriteback : inspected ? resolvePortWritebackTargets({ ...context, mode: 'docker' }) : {};
  for (const role of portRoles) {
    if (composeTargets[role]?.writable) {
      composeRuntimeOverrides[role] = composePortSupport[role] === 'env' && project[portField(role, 'custom')] != null && !project.portWritebackOrigins?.[role];
      composePortSupport[role] = 'file';
    } else if (composeTargets[role]?.supportKind === 'unsupported' && composePortSupport[role] === 'env') {
      composePortSupport[role] = 'fixed';
    }
  }
  const composeInspected = inspected ? { ...inspected, composePortSupport, composeRuntimeOverrides } : {};
  const composePlan = buildComposeLaunchPlan({ ...project, rolePresence: docker ? rolePresence : undefined }, composeInspected);
  if (docker && inspected) ({ frontendPort, backendPort } = composePlan.effectivePorts);
  const port = docker ? composePlan.effectivePorts.frontendPort ?? composePlan.effectivePorts.backendPort : localPlan.entryPort;
  const bindingProject = { ...project, ...composeInspected, rolePresence, launchMode: mode, detectedFrontendPort, detectedBackendPort,
    processMode: mode, portSources, frontendPort: docker && inspected ? inspected.frontendPort : frontendPort,
    backendPort: docker && inspected ? inspected.backendPort : backendPort, localBindings: localPlan.bindings };
  const bindings = getEffectiveBindings(bindingProject);
  const fallback = docker ? inspected?.defaultUrl : local.defaultUrl;
  const savedUrl = rolePresence.frontend === 'absent' && staleInvalidOverrides.frontend && loopbackPort(project.frontendUrl) === staleInvalidOverrides.frontend
    ? '' : project.frontendUrl;
  const frontendUrl = savedUrl && project.frontendUrlSource === 'user' && loopbackPort(savedUrl) != null && rolePresence.frontend === 'absent' ? savedUrl :
    port ? projectPortUrl(savedUrl, port) : savedUrl || fallback || '';
  const healthCheckPortMismatch = healthMismatch(project, bindings);
  return {
    context: { ...context, detectedBackendPort }, localPlan, composePlan, bindings, port, entryPort: port, frontendUrl,
    projection: {
      entryPort: port, rolePresence, portRolesPresent, staleInvalidOverrides, portWriteback,
      originFrontendPort: project.portWritebackOrigins?.frontend?.originalPort ?? null,
      originBackendPort: project.portWritebackOrigins?.backend?.originalPort ?? null,
      frontendPort, backendPort, effectiveFrontendPort: frontendPort, effectiveBackendPort: backendPort,
      detectedFrontendPort: detectedFrontendPort ?? null, detectedBackendPort: detectedBackendPort ?? null,
      portSources, portConfidence, portEnvKeys: local.portEnvKeys || {}, frontendDir: local.frontendDir || '', backendDir: local.backendDir || '',
      localOverrideSupport: localPlan.localOverrideSupport, activeRoles: localPlan.activeRoles, localBindings: localPlan.bindings,
      composePortSupport: composePlan.portSupport, composeRuntimeOverrides, composePortEnvVars: inspected?.composePortEnvVars || {},
      frontendServiceName: inspected?.frontendServiceName || '', backendServiceName: inspected?.backendServiceName || '',
      parsedServices: inspected?.parsedServices || [], hostPorts: [...new Set(bindings.map((b) => b.port))],
      healthCheckPortMismatch
    }
  };
}

function loopbackPort(value) {
  try {
    const url = new URL(value);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)) return Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  } catch {}
  return null;
}

function presenceFor(docker, local, inspected, devCommand, targets) {
  const present = role => docker ? Boolean(inspected?.[`${role}ServiceName`]) : Boolean(local[`${role}Dir`] || local[portField(role, 'detected')] || targets[role].writable || commandRoles(devCommand).includes(role));
  const unknownDockerServices = docker && inspected?.parsedServices?.some(service => service.role === 'compose');
  return Object.fromEntries(portRoles.map(role => [role, present(role) ? 'present' :
    !unknownDockerServices && present(role === 'frontend' ? 'backend' : 'frontend') && (docker || !local.isMultiService) ? 'absent' : 'unknown']));
}

function healthMismatch(project, bindings) {
  if (project.customFrontendPort == null && project.customBackendPort == null) return false;
  try {
    const url = new URL(project.healthCheckUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return false;
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : url.protocol === 'http:' ? 80 : null);
    const endpoints = bindings.filter(({ role }) => role === 'frontend' || role === 'backend');
    return Boolean(port && endpoints.some(({ role, port }) => (role === 'frontend' ? project.customFrontendPort : project.customBackendPort) === port) &&
      endpoints.every((binding) => binding.port !== port));
  } catch { return false; }
}

const derivedFields = ['detectedFrontendPort', 'detectedBackendPort', 'effectiveFrontendPort', 'effectiveBackendPort',
  'portSources', 'portConfidence', 'portEnvKeys', 'frontendDir', 'backendDir', 'activeRoles', 'localOverrideSupport', 'localBindings',
  'composePortSupport', 'composePortEnvVars', 'frontendServiceName', 'backendServiceName', 'parsedServices', 'hostPorts',
  'observedPort', 'observedUrl', 'launchPorts', 'needsRestartForPorts', 'healthCheckPortMismatch', 'entryPort',
  'rolePresence', 'portRolesPresent', 'staleInvalidOverrides', 'portWriteback', 'portWritebackOrigins', 'originFrontendPort', 'originBackendPort', 'composeRuntimeOverrides'];

export function trustedPortUpdates(updates, previous = {}, { add = false } = {}) {
  validatePorts(updates);
  const clean = { ...updates };
  for (const key of derivedFields) delete clean[key];
  if (clean.launchMode && !['local', 'hybrid', 'docker', 'docker-watch', 'app'].includes(clean.launchMode)) throw new Error('无效的启动模式');
  const { clearStaleOverrides, portRetryContext, portSyncResolution } = clean;
  delete clean.clearStaleOverrides;
  delete clean.portRetryContext;
  delete clean.portSyncResolution;
  if (!add && clearStaleOverrides !== undefined) {
    if (!Array.isArray(clearStaleOverrides) || clearStaleOverrides.some(role => !portRoles.includes(role))) throw new Error('无效的端口清理请求');
    const { projection } = inspectProjectPorts(previous);
    for (const role of clearStaleOverrides) if (projection.rolePresence[role] === 'absent') {
      clean[portField(role, 'custom')] = null;
      clean[portField(role)] = null;
      if (loopbackPort(previous.frontendUrl) === projection.staleInvalidOverrides[role]) {
        clean.frontendUrl = '';
        clean.frontendUrlSource = 'auto';
      }
    }
  }
  if (!add && portSyncResolution !== undefined && !['keep-manual', 'force-restore'].includes(portSyncResolution)) throw new Error('无效的端口漂移处理选项');
  if (!add && portRetryContext !== undefined) {
    const { targetMode, role, expectedPort } = portRetryContext || {};
    if (!['local', 'hybrid', 'docker', 'docker-watch'].includes(targetMode) || !portRoles.includes(role) ||
        !Number.isInteger(expectedPort) || expectedPort < 1 || expectedPort > 65535 || clean[portField(role, 'custom')] == null) throw new Error('无效的端口重试上下文');
    const candidate = { ...previous, ...clean };
    const { context, bindings, projection } = inspectProjectPorts({ ...candidate, [portField(role, 'custom')]: previous[portField(role, 'custom')] });
    const identityChanged = ['projectDir', 'linkedProjectId', 'composePath', 'composeOverride', 'devCommand', 'launchMode'].some(key => clean[key] !== undefined && clean[key] !== previous[key]);
    if (identityChanged || context.mode !== targetMode || projection.rolePresence[role] === 'absent' ||
        !bindings.some(b => b.role === role && b.overridable && b.port === expectedPort) ||
        (projection.portWriteback[role].writable && projection.portWriteback[role].target.currentPort !== expectedPort)) {
      throw Object.assign(new Error('端口重试模式或生效端口已改变，请重新检查冲突'), { code: 'PORT_RETRY_CONTEXT_MISMATCH' });
    }
  }
  if (!add && !['projectDir', 'composePath', 'composeOverride', 'devCommand', 'launchMode', 'customFrontendPort', 'customBackendPort'].some((key) => clean[key] !== undefined)) return clean;
  const next = { ...previous, ...clean };
  const local = next.projectDir || next.composePath ? detectLocalProject(next.projectDir || path.dirname(next.composePath)) : {};
  if (next.kind === 'service' && clean.projectDir !== undefined && clean.composePath === undefined && clean.projectDir !== previous.projectDir) {
    clean.composePath = next.composePath = local.composePath || '';
    if (clean.composeOverride === undefined) {
      const choices = local.composeOverrides || [];
      clean.composeOverride = next.composeOverride = choices.includes(previous.composeOverride) ? previous.composeOverride : choices[0] || '';
    }
    if (!next.composePath && previous.composePath && clean.launchMode === undefined) {
      clean.launchMode = next.launchMode = 'local';
    }
    if (previous.projectType === 'compose' || previous.projectType === 'local') {
      clean.projectType = next.projectType = next.composePath ? 'compose' : 'local';
    }
  }
  const { projection } = inspectProjectPorts(next, local);
  clean.detectedFrontendPort = projection.detectedFrontendPort;
  clean.detectedBackendPort = projection.detectedBackendPort;
  const rebound = ['projectDir', 'composePath', 'composeOverride', 'launchMode'].some((key) => clean[key] !== undefined && clean[key] !== previous[key]);
  const hasCompose = Boolean(inspectProjectCompose(next));
  if ((rebound || add) && (local.projectDir && fs.existsSync(local.projectDir) || hasCompose)) {
    for (const role of ['Frontend', 'Backend']) {
      const field = `${role.toLowerCase()}Port`;
      const baseline = clean[`detected${role}Port`];
      const custom = next[`custom${role}Port`];
      if (custom != null || baseline != null || (role === 'Frontend' && local.backendDir && !local.frontendDir) || hasCompose) {
        clean[field] = custom ?? baseline;
      } else if (rebound && clean[field] === undefined) clean[field] = null;
    }
  }
  return clean;
}

export async function updateProjectPortConfig({ load, updates, save, onPortChange }) {
  const initial = load();
  if (!initial) return null;
  const root = project => project.projectDir || (project.composePath ? path.dirname(project.composePath) : '');
  return withProjectSyncLock(root(initial), () => {
    const previous = load();
    if (!previous) return null;
    try {
      invalidatePortCache(root(previous));
      invalidateComposeCache();
      if (root(previous) !== root(initial)) throw new Error('项目目录已变更，请重试');
      const clean = trustedPortUpdates(updates, previous);
      const next = { ...previous, ...clean };
      const portEdit = portRoles.some(role => Object.hasOwn(clean, portField(role, 'custom')));
      const rebound = ['projectDir', 'linkedProjectId'].some(key => clean[key] !== undefined && clean[key] !== previous[key]);
      if (rebound && portEdit) throw new Error('请先保存项目目录或关联项目，再修改端口');
      const before = inspectProjectPorts(previous);
      const planned = inspectProjectPorts(next);
      const edits = { portSyncResolution: updates?.portSyncResolution };
      for (const role of portRoles) {
        const field = portField(role, 'custom');
        if (!Object.hasOwn(clean, field)) continue;
        if (planned.projection.rolePresence[role] === 'absent') {
          if (clean[field] != null && clean[field] !== previous[field]) throw new Error('当前启动模式不存在该端口角色');
          if (clean[field] != null) delete clean[field];
          if (updates.clearStaleOverrides?.includes(role)) clean[portField(role, 'detected')] = null;
          if (previous.portWritebackOrigins?.[role] && !updates.clearStaleOverrides?.includes(role)) edits[field] = clean[field];
          continue;
        }
        edits[field] = clean[field];
      }
      if (edits.portSyncResolution && !portRoles.some(role => edits[portField(role, 'custom')] === null && previous.portWritebackOrigins?.[role])) throw new Error('漂移处理必须针对正在恢复的已跟踪端口');
      const docker = ['docker', 'docker-watch'].includes(planned.context.mode);
      const runtimeBackendPort = ports => ports.bindings.find(binding => binding.role === 'backend')?.port;
      const runtimeBackend = docker ? planned.projection.composePortSupport.backend === 'env' : planned.localPlan.localOverrideSupport.backend === 'cli+env';
      const published = planned.composePlan.services[planned.composePlan.roleServices.backend]?.find(p => p.host === runtimeBackendPort(planned));
      const localTcp = !docker || published?.protocol === 'tcp' && ['', '0.0.0.0', '::', '127.0.0.1', '[::1]', '::1'].includes(published.hostIp || '');
      const plan = planPortFileUpdate({ context: planned.context, targets: planned.projection.portWriteback, previous, updates: edits,
        frontendDir: localTcp && planned.projection.rolePresence.frontend === 'present' ? planned.projection.frontendDir : '',
        backendPort: runtimeBackendPort(before), runtimeBackendPort: runtimeBackend && localTcp ? runtimeBackendPort(planned) : null });
      if (plan.success === false) return { syncedFiles: [], proxySyncedFiles: [], rollbackFailedFiles: [], projection: before.projection, ...plan };
      const configurationChanged = portEdit || ['composePath', 'composeOverride', 'devCommand', 'launchMode', 'frontendUrl', 'healthCheckUrl', 'projectDir', 'linkedProjectId']
        .some(key => clean[key] !== undefined && clean[key] !== previous[key]);
      if (configurationChanged) onPortChange?.(previous);
      const result = commitPortPatches(planned.context, plan.patches, hashes => {
        const origins = plan.originsForCommit(hashes);
        if (origins !== undefined) clean.portWritebackOrigins = origins;
        if (portEdit || plan.patches.length) {
          const { projection } = inspectProjectPorts({ ...previous, ...clean });
          for (const role of portRoles) clean[portField(role, 'detected')] = projection.rolePresence[role] === 'absent' ? null : projection[portField(role, 'detected')];
        }
        return save(clean, PORT_WRITEBACK_COMMIT);
      });
      const refreshed = inspectProjectPorts(load() || previous);
      return { ...result, projection: refreshed.projection, proxySkippedReason: plan.proxySkippedReason };
    } catch (err) {
      invalidatePortCache(root(previous));
      invalidateComposeCache();
      return { success: false, code: err.code, error: err.message, syncedFiles: [], proxySyncedFiles: [], rollbackFailedFiles: [] };
    }
  });
}