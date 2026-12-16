const roles = ['frontend', 'backend'];
const suffix = (role) => role[0].toUpperCase() + role.slice(1) + 'Port';
export const isPortEnvKey = (key) => typeof key === 'string' && /^[A-Za-z_]\w*$/.test(key) &&
  !/^(?:PATH|HOME|SHELL|ENV|BASH_ENV|ZDOTDIR|NODE_OPTIONS|NODE_PATH|LD_\w+|DYLD_\w+|DOCKER_(?:HOST|CONTEXT|CONFIG|TLS|TLS_VERIFY|CERT_PATH)|COMPOSE_(?:PROJECT_NAME|FILE|ENV_FILES|PROFILES|DISABLE_ENV_FILE)|__proto__|constructor|prototype)$/i.test(key);
const valid = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;
const reserved = new Set([3306, 5432, 6379, 27017, 5672, 9200, 9300, 11211]);

export function extractConflictPort(error) {
  const text = String(error || '');
  const match = text.match(/(?:\b(?:server\.)?port\s*[:=]?\s*|端口\s*[:：]?\s*)(\d{1,5})\b/i) ||
    text.match(/(?:\b(?:localhost|(?:\d{1,3}\.){3}\d{1,3})|\[[\da-f:]+\]|\*|::):(?::)?(\d{1,5})\b/i) ||
    text.match(/(?:^|\s):(\d{1,5})\b(?!:\d)/);
  const port = Number(match?.[1]);
  return valid(port) ? port : null;
}

export function commandRoles(command = '') {
  const roles = [];
  if (/(?:^|[\s/"'])(?:vite|next|nuxt|nuxi|astro|ng|vue-cli-service|react-scripts)(?=[\s"']|$)|\bhttp\.server\b/.test(command)) roles.push('frontend');
  if (/(?:^|[\s/"'])(?:uvicorn|flask|mvnw?|gradlew?|java|nest)(?=[\s"']|$)|\bmanage\.py\b|\b(?:go|cargo)\s+run\b/.test(command)) roles.push('backend');
  return roles;
}

export function isRoleOverridable(support) {
  return ['cli+env', 'env-only', 'file-writeback', 'env', 'file'].includes(support);
}

function expectedLocalRoles(item) {
  if (Array.isArray(item.activeRoles)) return item.activeRoles;
  const available = roles.filter((role) => item.rolePresence?.[role] !== 'absent' && (item[`${role}Dir`] || valid(item[`${role}Port`]) ||
    valid(item[`detected${suffix(role)}`]) || valid(item[`custom${suffix(role)}`])));
  const command = String(item.devCommand || '').trim();
  if (!command) return available;
  const cd = command.match(/^cd\s+(['"]?)([^'"]+?)\1\s*&&\s*/);
  const body = cd ? command.slice(cd[0].length) : command;
  const matches = commandRoles(body);
  if (/[;&|\n]|\b(?:concurrently|npm-run-all)\b|^(?:bash|sh|zsh)\s/.test(body)) return [...new Set([...available, ...matches])];
  if (cd) {
    const sub = cd[2].replace(/^\.\//, '').replace(/\/$/, '');
    const named = roles.find((role) => item[`${role}Dir`] === sub);
    if (named) return [named];
    if (/(?:^|\/)(?:frontend|web|client|ui|admin|portal)$/.test(sub)) return ['frontend'];
    if (/(?:^|\/)(?:backend|server|api|services?|core)$/.test(sub)) return ['backend'];
  }
  if (matches.length) return matches;
  return available.length > 1 ? ['frontend'] : available;
}

export function getEffectiveBindings(item) {
  const mode = item.launchMode || item.mode || (['local', 'hybrid', 'docker', 'docker-watch'].includes(item.processMode) ? item.processMode : null) ||
    (item.composePath || (item.hostPorts?.length && !item.devCommand && !item.activeRoles) ? 'docker' : 'local');
  const docker = mode === 'docker' || mode === 'docker-watch';
  const hybrid = mode === 'hybrid';
  const result = [];
  const servicePorts = new Set();
  const represented = new Set();
  if (docker || hybrid) {
    for (const service of item.parsedServices || []) {
      const role = roles.find((r) => item.rolePresence?.[r] !== 'absent' && (item[`${r}ServiceName`] === service.name ||
        (!item[`${r}ServiceName`] && service.role === r && !represented.has(r))));
      const middleware = service.role === 'middleware' || item.middlewareServices?.includes(service.name) ||
        item.databases?.some((db) => db.service === service.name);
      if (hybrid && !middleware) continue;
      const override = role && (item.composePortSupport?.[role] === 'env' || item.composeRuntimeOverrides?.[role]) ? item[`custom${suffix(role)}`] : null;
      const primary = service.ports?.find((p) => !p.isDynamic && (valid(p.host) || (valid(override) && p.envVar)));
      for (const mapping of service.ports || []) {
        if (valid(mapping.host)) servicePorts.add(mapping.host);
        const side = docker && mapping === primary && role;
        if (side) represented.add(side);
        const overridable = Boolean(side && isRoleOverridable(item.composePortSupport?.[side]));
        const port = (side ? override : null) ?? mapping.host;
        if (valid(port)) result.push({ port, role: side || (middleware ? 'middleware' : 'compose'), source: service.name, overridable });
      }
    }
    if (docker) {
      for (const role of roles) {
        if (represented.has(role) || item.rolePresence?.[role] === 'absent') continue;
        const overridable = isRoleOverridable(item.composePortSupport?.[role]);
        const baseline = item[`detected${suffix(role)}`] ?? item[`${role}Port`];
        if (valid(baseline)) servicePorts.add(baseline);
        const port = (item.composePortSupport?.[role] === 'env' || item.composeRuntimeOverrides?.[role] ? item[`custom${suffix(role)}`] : null) ?? baseline;
        if (valid(port)) result.push({ port, role, source: item.portSources?.[role] || 'compose', overridable });
      }
      for (const port of item.hostPorts || []) {
        if (valid(port) && !servicePorts.has(port) && !result.some((binding) => binding.port === port)) result.push({ port, role: 'compose', source: 'compose', overridable: false });
      }
      return result;
    }
  }
  if (Array.isArray(item.localBindings)) return [...result, ...item.localBindings.filter(b => item.rolePresence?.[b.role] !== 'absent')];
  for (const role of expectedLocalRoles(item)) {
    if (!roles.includes(role) || item.rolePresence?.[role] === 'absent') continue;
    const support = item.localOverrideSupport?.[role];
    const overridable = support === undefined || isRoleOverridable(support);
    const port = (overridable && support !== 'file-writeback' ? item[`custom${suffix(role)}`] : null) ?? item[`detected${suffix(role)}`] ?? item[`${role}Port`];
    if (valid(port)) result.push({ port, role, source: item.portSources?.[role] || 'local', overridable });
  }
  return result;
}

export function findProjectIdentity(items, item, { linkedId = item.linkedProjectId } = {}) {
  if (linkedId) {
    const linked = items.find((p) => p.id === linkedId || p.linkedProjectId === linkedId);
    if (linked) return linked;
  }
  const normalized = (value) => typeof value === 'string' ? value.replace(/\/+$/, '') : '';
  for (const key of ['composePath', 'appPath', 'projectDir']) {
    const value = normalized(item[key]);
    if (!value) continue;
    const match = items.find((p) => normalized(p[key]) === value &&
      (key !== 'projectDir' || normalized(p.composePath) === normalized(item.composePath)));
    if (match) return match;
  }
  return undefined;
}

export function collectOccupiedPorts(projects = [], portfolioItems = [], { excludeIds = [], excludeKeys = [] } = {}) {
  const excludedIds = new Set(excludeIds);
  const excludedKeys = new Set(excludeKeys);
  const occupied = new Map();
  const seen = [];
  for (const item of portfolioItems) {
    if (excludedIds.has(item?.id) && item?.linkedProjectId) excludedIds.add(item.linkedProjectId);
  }
  for (const item of [...projects, ...portfolioItems]) {
    if (!item || (item.kind && item.kind !== 'service')) continue;
    if (findProjectIdentity(seen, item) || (item.id && seen.some((p) => p.id === item.id))) continue;
    seen.push(item);
    if (excludedIds.has(item.id) || excludedIds.has(item.linkedProjectId) ||
        [item.id, item.composePath || item.appPath || item.projectDir, item.key].some((key) => key && excludedKeys.has(key))) continue;
    for (const { port, role } of getEffectiveBindings(item)) {
      if (!occupied.has(port)) occupied.set(port, []);
      occupied.get(port).push({ id: item.id, name: item.name, role });
    }
  }
  return occupied;
}

export function detectConfiguredPortConflicts(target, occupiedMap) {
  const bindings = getEffectiveBindings(target);
  const conflicts = (role) => bindings.filter((b) => b.role === role).flatMap(({ port }) =>
    (occupiedMap.get(port) || []).filter((owner) => !owner.id || (owner.id !== target.id && owner.id !== target.linkedProjectId)));
  const frontendConflicts = conflicts('frontend');
  const backendConflicts = conflicts('backend');
  const samePortConflict = bindings.some((b) => b.role === 'frontend' && bindings.some((other) => other.role === 'backend' && b.port === other.port));
  return { frontendConflicts, backendConflicts, samePortConflict, hasConflict: Boolean(samePortConflict || frontendConflicts.length || backendConflicts.length) };
}

export function suggestAvailablePort(preferredPort, occupiedPortsSet, { min = 1024, max = 65535 } = {}) {
  min = Math.max(1, Math.ceil(min));
  max = Math.min(65535, Math.floor(max));
  const start = valid(preferredPort) && preferredPort >= min && preferredPort <= max ? preferredPort : min;
  for (let offset = 0; offset <= max - min; offset++) {
    const port = min + (start - min + offset) % (max - min + 1);
    if (!occupiedPortsSet.has(port) && !reserved.has(port)) return port;
  }
  return null;
}

export function autoResolveBatchPortConflicts(candidates, existingOccupiedMap) {
  const occupied = new Set(existingOccupiedMap.keys());
  const pending = [];
  const unresolvedIds = new Set();
  const fixedOwners = new Map();
  for (const item of candidates) {
    const bindings = getEffectiveBindings(item);
    for (const b of bindings.filter((b) => !b.overridable || !roles.includes(b.role))) {
      if (occupied.has(b.port)) {
        unresolvedIds.add(item.id);
        if (fixedOwners.has(b.port)) unresolvedIds.add(fixedOwners.get(b.port));
      }
      fixedOwners.set(b.port, item.id);
      occupied.add(b.port);
    }
  }
  for (const item of candidates) {
    for (const b of getEffectiveBindings(item).filter((b) => b.overridable && roles.includes(b.role))) {
      if (occupied.has(b.port)) pending.push([item, b]);
      else occupied.add(b.port);
    }
  }
  let resolvedCount = 0;
  for (const [item, binding] of pending) {
    const port = suggestAvailablePort(binding.port + 1, occupied);
    if (port === null) unresolvedIds.add(item.id);
    else {
      occupied.add(port);
      item[`custom${suffix(binding.role)}`] = port;
      resolvedCount++;
    }
  }
  return { resolvedCount, unresolvedIds: [...unresolvedIds] };
}
