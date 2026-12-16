import fs from 'node:fs';
import path from 'node:path';
import { getEffectiveBindings } from '../../shared/portConflictPlanner.js';
import { inspectComposeFile } from './composeParser.js';
import { detectLocalProject } from './projectDetector.js';
import { buildComposeLaunchPlan, planLocalLaunch } from './portOverride.js';
import { projectPortUrl, validatePorts } from './store.js';

export function inspectProjectCompose(project) {
  return project.composePath && fs.existsSync(project.composePath)
    ? inspectComposeFile(project.composePath, { overrideFile: project.composeOverride }) : null;
}

export function composeOptions(project) {
  const plan = buildComposeLaunchPlan(project, inspectProjectCompose(project) || {});
  return { overrideFile: plan.overrideFile, extraEnv: plan.env };
}

export function inspectProjectPorts(project, local, inspected) {
  const projectDir = project.projectDir || (project.composePath ? path.dirname(project.composePath) : '');
  const mode = project.launchMode || (project.composePath ? 'docker' : 'local');
  const docker = mode === 'docker' || mode === 'docker-watch';
  local ??= projectDir && fs.existsSync(projectDir) ? detectLocalProject(projectDir) : {};
  inspected ??= inspectProjectCompose(project);
  const hasLocal = Boolean(local.projectDir && fs.existsSync(local.projectDir));
  const detectedFrontendPort = docker && inspected ? inspected.frontendPort : hasLocal ? local.detectedFrontendPort : project.detectedFrontendPort;
  const detectedBackendPort = docker && inspected ? inspected.backendPort : hasLocal ? local.detectedBackendPort : project.detectedBackendPort;
  const portSources = docker && inspected ? Object.fromEntries(['frontend', 'backend'].filter((role) => inspected[`${role}ServiceName`]).map((role) => [role, `${path.basename(project.composePath)} (${inspected[`${role}ServiceName`]})`])) : local.portSources || {};
  const portConfidence = docker && inspected ? {
    frontend: inspected.frontendPort == null ? 'none' : 'explicit', backend: inspected.backendPort == null ? 'none' : 'explicit'
  } : local.portConfidence || { frontend: 'none', backend: 'none' };
  const legacyFrontend = (docker && inspected && inspected.frontendPort == null) || (!docker && local.backendDir && !local.frontendDir) ? null : project.frontendPort;
  const legacyBackend = docker && inspected && inspected.backendPort == null ? null : project.backendPort;
  const frontendPort = project.customFrontendPort ?? detectedFrontendPort ?? legacyFrontend ?? null;
  const backendPort = project.customBackendPort ?? detectedBackendPort ?? legacyBackend ?? null;
  const devCommand = project.devCommand?.trim() || local.devCommand || '';
  const launchDetection = hasLocal ? local : { detectedFrontendPort, detectedBackendPort };
  const localPlan = planLocalLaunch({ ...project, projectDir, frontendPort: legacyFrontend, backendPort: legacyBackend, devCommand }, launchDetection);
  const composePlan = buildComposeLaunchPlan(project, inspected || {});
  const port = docker ? composePlan.effectivePorts.frontendPort ?? composePlan.effectivePorts.backendPort
    : localPlan.launchPorts.frontendPort ?? localPlan.launchPorts.backendPort;
  const bindingProject = { ...project, ...inspected, launchMode: mode, detectedFrontendPort, detectedBackendPort,
    processMode: mode, portSources, frontendPort: docker && inspected ? inspected.frontendPort : frontendPort,
    backendPort: docker && inspected ? inspected.backendPort : backendPort, localBindings: localPlan.bindings };
  const bindings = getEffectiveBindings(bindingProject);
  const fallback = docker ? inspected?.defaultUrl : local.defaultUrl;
  const frontendUrl = port ? projectPortUrl(project.frontendUrl, port) : project.frontendUrl || fallback || '';
  const healthCheckPortMismatch = healthMismatch(project, bindings);
  return {
    localPlan, composePlan, bindings, port, frontendUrl,
    projection: {
      frontendPort, backendPort, effectiveFrontendPort: frontendPort, effectiveBackendPort: backendPort,
      detectedFrontendPort: detectedFrontendPort ?? null, detectedBackendPort: detectedBackendPort ?? null,
      portSources, portConfidence, portEnvKeys: local.portEnvKeys || {}, frontendDir: local.frontendDir || '', backendDir: local.backendDir || '',
      localOverrideSupport: localPlan.localOverrideSupport, activeRoles: localPlan.activeRoles,
      composePortSupport: composePlan.portSupport, composePortEnvVars: inspected?.composePortEnvVars || {},
      frontendServiceName: inspected?.frontendServiceName || '', backendServiceName: inspected?.backendServiceName || '',
      parsedServices: inspected?.parsedServices || [], hostPorts: [...new Set(bindings.map((b) => b.port))],
      healthCheckPortMismatch
    }
  };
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
  'portSources', 'portConfidence', 'portEnvKeys', 'frontendDir', 'backendDir', 'activeRoles', 'localOverrideSupport',
  'composePortSupport', 'composePortEnvVars', 'frontendServiceName', 'backendServiceName', 'parsedServices', 'hostPorts',
  'observedPort', 'observedUrl', 'launchPorts', 'needsRestartForPorts', 'healthCheckPortMismatch'];

export function trustedPortUpdates(updates, previous = {}, { add = false } = {}) {
  validatePorts(updates);
  const clean = { ...updates };
  for (const key of derivedFields) delete clean[key];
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