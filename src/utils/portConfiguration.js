import {
  collectOccupiedPorts, detectConfiguredPortConflicts, extractConflictPort, findProjectIdentity, getEffectiveBindings, suggestAvailablePort
} from '../../shared/portConflictPlanner.js';

export const portRoles = [
  { id: 'frontend', label: '前端端口', custom: 'customFrontendPort', detected: 'detectedFrontendPort', port: 'frontendPort' },
  { id: 'backend', label: '后端端口', custom: 'customBackendPort', detected: 'detectedBackendPort', port: 'backendPort' }
];
export const invalidPortMessage = '端口号必须为 1–65535 的整数';

export function parsePortDraft(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return /^\d+$/.test(text) && number >= 1 && number <= 65535 ? number : undefined;
}

export function resolvePortConflictTarget(project, conflict, error) {
  const conflictPort = parsePortDraft(conflict?.port) || extractConflictPort(error);
  const mode = project.launchMode || project.mode ||
    (['local', 'hybrid', 'docker', 'docker-watch'].includes(project.processMode) ? project.processMode : null) ||
    (project.composePath || project.hasCompose || (project.hostPorts?.length && !project.devCommand && !project.activeRoles) ? 'docker' : 'local');
  const docker = mode === 'docker' || mode === 'docker-watch';
  const isAppRole = role => portRoles.some(({ id }) => id === role);

  if (conflictPort) {
    const matches = getEffectiveBindings({ ...project, launchMode: mode }).filter(({ port }) => port === conflictPort);
    const other = matches.find(({ role }) => !isAppRole(role));
    if (other || !matches.length) {
      return { role: null, source: other?.source ?? conflict?.source, conflictPort, currentPort: null, ambiguous: false, docker, overridable: false };
    }
    const editable = matches.filter(({ overridable }) => overridable);
    const explicit = matches.find(({ role }) => role === conflict?.role);
    const target = explicit || editable[0] || matches[0];
    return {
      role: target.role, source: target.source, conflictPort, currentPort: target.port, docker,
      ambiguous: !explicit && new Set(editable.map(({ role }) => role)).size > 1,
      overridable: Boolean(target.overridable)
    };
  }

  const configured = portRoles.filter(({ port }) => parsePortDraft(project[port]));
  const explicit = portRoles.find(({ id }) => id === conflict?.role);
  const target = explicit || (configured.length === 1 ? configured[0] : portRoles[0]);
  return {
    role: target.id,
    conflictPort,
    currentPort: parsePortDraft(project[target.port]) || null,
    ambiguous: !explicit && configured.length === 2,
    docker,
    overridable: docker ? project.composePortSupport?.[target.id] === 'env'
      : project.localOverrideSupport?.[target.id] !== 'unsupported'
  };
}

export function portRetryOccupiedSet(projects, portfolioItems, conflicts, conflictPort) {
  const occupied = new Set(collectOccupiedPorts(projects, portfolioItems).keys());
  if (conflictPort) occupied.add(conflictPort);
  for (const [key, conflict] of Object.entries(conflicts || {})) {
    const port = parsePortDraft(key);
    if (port && conflict?.occupied) occupied.add(port);
  }
  return occupied;
}

export function suggestPortRetry(target, occupied, after) {
  const unavailable = target.currentPort && !occupied.has(target.currentPort) ? new Set(occupied).add(target.currentPort) : occupied;
  return suggestAvailablePort((after || target.conflictPort || target.currentPort || 3000) + 1, unavailable);
}

export function portDraftUpdates(item, draft) {
  const updates = {};
  for (const role of portRoles) {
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

export function previewPortDraft(item, draft) {
  const preview = { ...item };
  // hostPorts is a snapshot of the old projection. Keep only supplemental
  // bindings that cannot be recomputed from the role and Compose metadata.
  const described = new Set(getEffectiveBindings({ ...item, hostPorts: [] }).map(({ port }) => port));
  preview.hostPorts = (item.hostPorts || []).filter((port) => !described.has(port));
  for (const role of portRoles) {
    if (!Object.hasOwn(draft, role.id)) continue;
    const port = parsePortDraft(draft[role.id]);
    if (port === undefined) continue;
    preview[role.custom] = port;
    if (port === null && item[role.custom] != null) preview[role.port] = item[role.detected] ?? null;

    // Keep explicit command bindings for unedited roles and fixed bindings.
    if (!Array.isArray(preview.localBindings) || port === (item[role.custom] ?? null)) continue;
    if (preview.localBindings.some(binding => binding.role === role.id)) {
      const nextPort = port ?? parsePortDraft(item[role.detected]);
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
