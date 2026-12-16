import {
  collectOccupiedPorts, detectConfiguredPortConflicts, extractConflictPort, findProjectIdentity, getEffectiveBindings, isRoleOverridable, suggestAvailablePort
} from '../../shared/portConflictPlanner.js';

export const portRoles = [
  { id: 'frontend', label: '前端端口', custom: 'customFrontendPort', origin: 'originFrontendPort', detected: 'detectedFrontendPort', port: 'frontendPort' },
  { id: 'backend', label: '后端端口', custom: 'customBackendPort', origin: 'originBackendPort', detected: 'detectedBackendPort', port: 'backendPort' }
];
export function visiblePortRoles(item) {
  return portRoles.filter(({ id }) => item?.rolePresence?.[id] !== 'absent' && item?.portRolesPresent?.[id] !== false);
}

function withVisibleRoles(item) {
  const absent = portRoles.filter(({ id }) => item.portRolesPresent?.[id] === false && item.rolePresence?.[id] !== 'absent');
  return absent.length ? { ...item, rolePresence: { ...item.rolePresence, ...Object.fromEntries(absent.map(({ id }) => [id, 'absent'])) } } : item;
}

export function portLaunchMode(project) {
  return project.launchMode || project.mode ||
    (['local', 'hybrid', 'docker', 'docker-watch'].includes(project.processMode) ? project.processMode : null) ||
    (project.composePath || project.hasCompose || (project.hostPorts?.length && !project.devCommand && !project.activeRoles) ? 'docker' : 'local');
}

export function portRoleCanOverride(project, role, mode = portLaunchMode(project)) {
  if (!visiblePortRoles(project).some(({ id }) => id === role)) return false;
  if (mode === 'docker' || mode === 'docker-watch') return isRoleOverridable(project.composePortSupport?.[role]);
  const support = project.localOverrideSupport?.[role];
  return support === undefined || isRoleOverridable(support);
}

export function portConfigUpdates(updates) {
  return portRoles.some(({ custom }) => Object.hasOwn(updates, custom)) ||
    ['clearStaleOverrides', 'portSyncResolution', 'portRetryContext'].some(key => Object.hasOwn(updates, key));
}

export function portSaveError(result, fallback = '端口配置保存失败') {
  const error = result?.error || fallback;
  const files = result?.rollbackFailedFiles;
  return files?.length ? `${error}。以下文件回滚失败，请检查：${files.join('、')}` : error;
}

export function portSaveFeedback(result, updates) {
  const parts = [];
  if (result?.syncedFiles?.length) parts.push(`已同步端口：${result.syncedFiles.join('、')}`);
  if (result?.proxySyncedFiles?.length) parts.push(`已同步代理：${result.proxySyncedFiles.join('、')}`);
  if (!parts.length) parts.push(updates.clearStaleOverrides ? '已清理无效端口覆盖' : '端口配置已保存');
  if (result?.proxySkippedReason) parts.push(`代理提示：${result.proxySkippedReason}`);
  return parts.join('；');
}

export function endpointPort(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  } catch {}
  return null;
}

export function showBackendPortBadge(item, mainEntryPort) {
  const backend = parsePortDraft(item.backendPort);
  return Boolean(backend && mainEntryPort && backend !== mainEntryPort &&
    visiblePortRoles(item).length === portRoles.length &&
    (parsePortDraft(item.frontendPort) || item.rolePresence?.frontend === 'present'));
}

export const invalidPortMessage = '端口号必须为 1–65535 的整数';

export function parsePortDraft(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return /^\d+$/.test(text) && number >= 1 && number <= 65535 ? number : undefined;
}

export function resolvePortConflictTarget(project, conflict, error) {
  const conflictPort = parsePortDraft(conflict?.port) || extractConflictPort(error);
  const mode = portLaunchMode(project);
  const docker = mode === 'docker' || mode === 'docker-watch';
  const visible = visiblePortRoles(project);
  const isAppRole = role => visible.some(({ id }) => id === role);
  const bindings = getEffectiveBindings({ ...withVisibleRoles(project), launchMode: mode });
  const canEdit = binding => binding.overridable && portRoleCanOverride(project, binding.role, mode);

  if (conflictPort) {
    const matches = bindings.filter(({ port }) => port === conflictPort);
    const other = matches.find(({ role }) => !isAppRole(role));
    if (other || !matches.length) {
      return { role: null, source: other?.source ?? conflict?.source, conflictPort, currentPort: null, ambiguous: false, docker, overridable: false };
    }
    const editable = matches.filter(canEdit);
    const explicit = matches.find(({ role }) => role === conflict?.role);
    const target = explicit || editable[0] || matches[0];
    return {
      role: target.role, source: target.source, conflictPort, currentPort: target.port, docker,
      ambiguous: !explicit && new Set(editable.map(({ role }) => role)).size > 1,
      overridable: canEdit(target)
    };
  }

  const configured = visible.filter(({ id }) => bindings.some(b => b.role === id));
  const explicit = visible.find(({ id }) => id === conflict?.role);
  const target = explicit || configured.find(({ id }) => bindings.some(b => b.role === id && canEdit(b))) || configured[0] || visible[0];
  const binding = bindings.find(b => b.role === target?.id);
  return {
    role: target?.id ?? null,
    conflictPort,
    currentPort: binding?.port ?? null,
    ambiguous: !explicit && configured.length > 1,
    docker,
    overridable: Boolean(binding && canEdit(binding))
  };
}

export function portRetryOccupiedSet(projects = [], portfolioItems = [], conflicts, conflictPort, attemptedProject) {
  const occupied = new Set(collectOccupiedPorts(projects.map(withVisibleRoles), portfolioItems.map(withVisibleRoles)).keys());
  if (conflictPort) occupied.add(conflictPort);
  if (attemptedProject) for (const { port } of getEffectiveBindings(withVisibleRoles(attemptedProject))) occupied.add(port);
  for (const [key, conflict] of Object.entries(conflicts || {})) {
    const port = parsePortDraft(key);
    if (port && conflict?.occupied) occupied.add(port);
  }
  return occupied;
}

export function suggestPortRetry(target, occupied, after) {
  if (!target || target.overridable === false) return null;
  const unavailable = target.currentPort && !occupied.has(target.currentPort) ? new Set(occupied).add(target.currentPort) : occupied;
  return suggestAvailablePort((after || target.conflictPort || target.currentPort || 3000) + 1, unavailable);
}

export function portDraftUpdates(item, draft) {
  const updates = {};
  for (const role of visiblePortRoles(item)) {
    if (!Object.hasOwn(draft, role.id)) continue;
    const port = parsePortDraft(draft[role.id]);
    if (port === undefined) throw new Error(invalidPortMessage);
    const current = item[role.custom] ?? null;
    if (port !== current && (current !== null || port !== (item[role.port] ?? item[role.detected]))) {
      updates[role.custom] = port;
    }
  }
  return updates;
}

export function previewPortDraft(project, draft) {
  const item = withVisibleRoles(project);
  const preview = { ...item };
  // hostPorts is a snapshot of the old projection. Keep only supplemental
  // bindings that cannot be recomputed from the role and Compose metadata.
  const described = new Set(getEffectiveBindings({ ...item, hostPorts: [] }).map(({ port }) => port));
  preview.hostPorts = (item.hostPorts || []).filter((port) => !described.has(port));
  const mode = portLaunchMode(item);
  const docker = mode === 'docker' || mode === 'docker-watch';
  for (const role of visiblePortRoles(item)) {
    if (!Object.hasOwn(draft, role.id)) continue;
    const port = parsePortDraft(draft[role.id]);
    if (port === undefined || !portRoleCanOverride(item, role.id, mode)) continue;
    if (docker && item.composePortSupport?.[role.id] === 'file') {
      const binding = getEffectiveBindings({ ...item, launchMode: mode }).find(b => b.role === role.id && b.overridable);
      if (!binding) continue;
      const next = port ?? item[role.origin] ?? item[role.detected] ?? binding.port;
      preview.parsedServices = preview.parsedServices?.map(service => {
        if (service.name !== binding.source) return service;
        const runtime = item.composeRuntimeOverrides?.[role.id] && parsePortDraft(item[role.custom]);
        const index = service.ports.findIndex(mapping => !mapping.isDynamic && (parsePortDraft(mapping.host) || (runtime && mapping.envVar)));
        return { ...service, ports: service.ports.map((mapping, i) => i === index ? { ...mapping, host: next } : mapping) };
      });
      preview[role.detected] = next;
      preview[role.port] = next;
      preview.composeRuntimeOverrides = { ...preview.composeRuntimeOverrides, [role.id]: false };
    } else if (!docker && item.localOverrideSupport?.[role.id] === 'file-writeback' && !Array.isArray(preview.localBindings)) {
      preview.localBindings = getEffectiveBindings({ ...item, launchMode: 'local' });
    }
    preview[role.custom] = port;
    if (port === null && item[role.custom] != null) preview[role.port] = item[role.origin] ?? item[role.detected] ?? null;

    // Keep explicit command bindings for unedited roles and fixed bindings.
    if (!Array.isArray(preview.localBindings) || port === (item[role.custom] ?? null)) continue;
    if (preview.localBindings.some(binding => binding.role === role.id)) {
      const nextPort = port ?? parsePortDraft(item[role.origin] ?? item[role.detected]);
      preview.localBindings = preview.localBindings.flatMap(binding => {
        if (binding.role !== role.id || !binding.overridable) return [binding];
        return nextPort ? [{ ...binding, port: nextPort }] : [];
      });
    } else {
      // An active role with no projected port can gain a binding from a draft.
      const binding = getEffectiveBindings({ ...preview, launchMode: 'local', localBindings: undefined })
        .find(binding => binding.role === role.id && binding.overridable);
      if (binding) preview.localBindings = [...preview.localBindings, binding];
    }
  }
  return preview;
}

export function bindingPorts(item) {
  // New main-process projections include only actual bindings, including an
  // empty array when nothing listens. Use the planner for legacy records.
  return Array.isArray(item.hostPorts) ? item.hostPorts : [...new Set(getEffectiveBindings(item).map(({ port }) => port))];
}

export function formatPortPair(item) {
  return [...new Set([item.frontendPort, item.backendPort].filter(Boolean))].map((port) => `:${port}`).join(' / ');
}

export function planScanPortConflicts(candidates, projects, portfolio) {
  const editable = candidates.filter((item) => item.selected && item.kind === 'service' && !item.inLauncher);
  const replaced = new Set(editable.map((item) => findProjectIdentity(portfolio, item)?.id).filter(Boolean));
  const existing = collectOccupiedPorts(projects, portfolio, { excludeIds: replaced });
  const planned = editable.map((item) => previewPortDraft(item, item.portDraft || {}));
  const occupied = new Map(existing);
  for (const [port, owners] of collectOccupiedPorts([], planned)) {
    occupied.set(port, [...(occupied.get(port) || []), ...owners]);
  }
  const readOnly = candidates.filter((item) => item.selected && item.kind === 'service' && item.inLauncher)
    .map((item) => ({ ...(projects.find((p) => p.id === item.linkedProjectId) || item), id: item.id, linkedProjectId: item.linkedProjectId }));
  const byId = new Map([...planned, ...readOnly].map((item) => {
    const conflicts = detectConfiguredPortConflicts(item, occupied);
    const resolvable = !item.linkedProjectId && getEffectiveBindings(item).some(({ role, overridable }) =>
      overridable && (conflicts.samePortConflict || conflicts[`${role}Conflicts`]?.length));
    return [item.id, { ...conflicts, resolvable }];
  }));
  return { planned, existing, byId };
}

export async function importScanSelection(addBatch, chosen) {
  const payload = chosen.map((item) => ({
    kind: item.kind,
    linkedProjectId: item.linkedProjectId || '',
    name: item.name,
    description: item.description || '',
    tech: item.tech || 'Docker',
    projectDir: item.projectDir || '',
    composePath: item.composePath || '',
    composeOverride: item.composeOverride || '',
    launchMode: item.launchMode,
    devCommand: item.devCommand || '',
    appPath: item.appPath || '',
    launchCommand: item.launchCommand || '',
    githubUrl: item.githubUrl || '',
    ...(item.kind === 'service' && !item.inLauncher ? portDraftUpdates(item, item.portDraft || {}) : {})
  }));
  const res = await addBatch(payload);
  if (!(res && res?.success !== false)) throw new Error(res?.error || '批量导入失败');
  return res;
}
