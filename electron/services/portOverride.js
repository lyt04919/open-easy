import path from 'node:path';
import { commandRoles, getEffectiveBindings, isPortEnvKey, isRoleOverridable } from '../../shared/portConflictPlanner.js';
import { explicitCommandPort, portNumber, readPortConfig } from './portDetector.js';

const rolePort = { frontend: 'FrontendPort', backend: 'BackendPort' };
const keys = { frontend: ['FRONTEND_PORT', 'VITE_PORT', 'WEB_PORT'], backend: ['BACKEND_PORT', 'SERVER_PORT', 'API_PORT'] };

// Preserve original quoting; do not rewrite shell expansions, redirects, or control operators.
function words(command) {
  const tokens = command.match(/(?:'[^']*'|"[^"$`\\]*"|[^\s'"\\$`;&|<>()#*?\[\]]+)+/g) || [];
  return tokens.join(' ') === command.trim().replace(/(?:'[^']*'|"[^"]*")|\s+/g, (part) => /^\s/.test(part) ? ' ' : part) ? tokens : null;
}
const unquote = (word = '') => word.replace(/^(['"])(.*)\1$/, '$2');
const composite = (body) => /[;&|\n]|\b(?:concurrently|npm-run-all|run-p|run-s)\b/.test(body);
const springPortOption = /(?:^|[\s="';&|])--server\.port(?=[=\s"';&|]|$)(?:[=\s]+["']?(\d{1,5})(?=[\s"';&|<>()]|$))?/g;
const isJava = word => /(?:^|\/)java$/.test(unquote(word));

function rewriteJavaPort(tokens, javaIndex, port, hasExplicit) {
  if (tokens.some(word => unquote(word) === '--')) return null;
  const jarIndex = tokens.findIndex((word, index) => index > javaIndex && unquote(word) === '-jar');
  if (jarIndex >= 0 && (!tokens[jarIndex + 1] || unquote(tokens[jarIndex + 1]).startsWith('-'))) return null;
  const next = [];
  let replaced = false;
  for (let i = 0; i < tokens.length; i++) {
    const word = unquote(tokens[i]);
    if (!/^--server\.port(?:=|$)/.test(word)) {
      next.push(tokens[i]);
      continue;
    }
    if (i <= (jarIndex < 0 ? javaIndex : jarIndex + 1)) return null;
    const value = word === '--server.port' ? tokens[++i] : word.slice('--server.port='.length);
    if (!portNumber(unquote(value))) return null;
    if (!replaced) next.push(`--server.port=${port}`);
    replaced = true;
  }
  if (!replaced) {
    if (hasExplicit || jarIndex < 0) return null;
    next.push(`--server.port=${port}`);
  }
  return next.join(' ');
}

function adapter(body) {
  if (/^(?:vite)(?:\s|$)/.test(body)) return ['frontend', '--port', 'vite'];
  if (/^next\s+dev\b/.test(body)) return ['frontend', '-p'];
  if (/^(?:(?:nuxt|nuxi|astro)\s+dev|(?:ng|vue-cli-service)\s+serve)\b/.test(body)) return ['frontend', '--port'];
  if (/^python3?\s+-m\s+http\.server\b/.test(body)) return ['frontend', '', 'http'];
  if (/^(?:(?:python3?\s+-m\s+)?uvicorn\b|flask\s+run\b)/.test(body)) return ['backend', '--port'];
  if (/^python3?\s+manage\.py\s+runserver\b/.test(body)) return ['backend', '', 'django'];
  return null;
}

function replaceFlags(args, flag, port, vite) {
  const next = [];
  for (let i = 0; i < args.length; i++) {
    const word = unquote(args[i]);
    if (/^(?:--port|-p)(?:=|$)/.test(word)) {
      if (!word.includes('=')) {
        if (!args[i + 1] || /^-/.test(args[i + 1])) return null;
        i++;
      }
    } else if (vite && /^--strictPort(?:=|$)/.test(word)) {
      if (word === '--strictPort' && /^(?:true|false)$/.test(args[i + 1])) i++;
    } else next.push(args[i]);
  }
  return [...next, flag, String(port), ...(vite ? ['--strictPort'] : [])];
}

function rewrite(command, tokens, cli, pkg, port) {
  if (!tokens || !cli) return null;
  const [, flag, kind] = cli;
  if (pkg) {
    if (!flag || !words(pkg.body) || composite(pkg.body)) return null;
    const args = tokens.slice(pkg.length);
    if (args[0] === '--') args.shift();
    if (args.includes('--') || words(pkg.body).includes('--')) return null;
    // Some parsers reject repeated options in the script body. Keep the package
    // runner only when it can safely forward flags, otherwise use env-only.
    if (/(?:\s)(?:-p|--port)(?:[=\s]|$)/.test(pkg.body) && !/^(?:vite|next|nuxt|nuxi|astro)\b/.test(pkg.body)) return null;
    const next = replaceFlags(args, flag, port, kind === 'vite');
    return next && [...tokens.slice(0, pkg.length), ...(pkg.manager === 'npm' ? ['--'] : []), ...next].join(' ');
  }
  if (tokens.includes('--')) return null;
  if (kind === 'http' || kind === 'django') {
    const args = tokens.slice(3);
    if (kind === 'http') {
      const position = args.findIndex((arg, i) => /^\d+$/.test(unquote(arg)) && !['--bind', '-b', '--directory', '-d', '--protocol', '-p'].includes(args[i - 1]));
      if (position >= 0) args[position] = String(port);
      else args.unshift(String(port));
    } else {
      const position = args.findIndex((arg) => /^(?:[^\s]+:)?\d+$/.test(unquote(arg)));
      if (position >= 0) args[position] = args[position].replace(/\d+(?=['"]?$)/, String(port));
      else args.unshift(String(port));
    }
    return [...tokens.slice(0, 3), ...args].join(' ');
  }
  const executable = command.match(/^(?:python3?\s+-m\s+uvicorn|(?:next|nuxt|nuxi|astro|ng|vue-cli-service|flask)\s+\S+|\S+)/)?.[0];
  const count = executable?.split(/\s+/).length || 1;
  const next = replaceFlags(tokens.slice(count), flag, port, kind === 'vite');
  return next && [...tokens.slice(0, count), ...next].join(' ');
}

export function planLocalLaunch(project = {}, detected = project, writeback = {}) {
  const command = String(project.devCommand || project.command || '').trim();
  const root = project.projectDir || project.cwd || '';
  const cd = command.match(/^(cd\s+("[^"$`\\]+"|'[^']+'|[\w./-]+)\s*&&\s*)/);
  const sub = cd ? unquote(cd[2]) : '.';
  const cwd = path.resolve(root || '.', sub);
  const body = cd ? command.slice(cd[0].length) : command;
  const tokens = words(body);
  const pm = body.match(/^(npm|pnpm|yarn|bun)\s+(?:(?:--prefix|-C)\s+("[^"$`\\]+"|'[^']+'|[\w./-]+)\s+)?(?:(run)\s+)?([\w:-]+)(?=\s|$)/);
  let pkg;
  if (root && pm && (pm[1] !== 'npm' || pm[3] || pm[4] === 'start')) {
    try {
      const packageCwd = path.resolve(cwd, unquote(pm[2]) || '.');
      const script = JSON.parse(readPortConfig(root, path.join(packageCwd, 'package.json')))?.scripts?.[pm[4]];
      if (typeof script === 'string') pkg = { body: script.trim(), length: words(pm[0]).length, manager: pm[1] };
    } catch {}
  }
  const inspected = pkg?.body || body;
  const springOptions = [...(pkg ? `${inspected}\n${body}` : body).matchAll(springPortOption)];
  const springPort = portNumber(springOptions.at(-1)?.[1]);
  const javaIndex = unquote(tokens?.[0]) === 'exec' ? 1 : 0;
  const directJava = !pkg && isJava(tokens?.[javaIndex]);
  const cli = adapter(inspected);
  const shell = /^(?:(?:bash|sh|zsh)\s|\S+\.(?:sh|command)(?:\s|$))/.test(body);
  const script = shell && tokens && unquote(tokens[/^(?:bash|sh|zsh)\s/.test(body) ? 1 : 0]);
  const fixedRoles = script && path.dirname(path.resolve(cwd, script)) === path.resolve(root || '.')
    ? detected.fixedScriptPorts?.[path.basename(script)] : null;
  const multi = composite(body) || composite(inspected) || shell;
  const rolePresence = project.rolePresence || detected.rolePresence;
  const available = Object.keys(rolePort).filter((role) => rolePresence?.[role] !== 'absent' &&
    (detected[`${role}Dir`] || detected[`detected${rolePort[role]}`] || project[`${role}Port`] || project[`custom${rolePort[role]}`] || writeback[role]?.target));
  const dirRoles = Object.keys(rolePort).filter((role) => detected[`${role}Dir`] && path.resolve(root || '.', detected[`${role}Dir`]) === cwd);
  if (cd && !dirRoles.length) {
    const leaf = path.basename(cwd);
    if (/^(?:front(?:end)?|web|client|ui|admin|portal)$/.test(leaf)) dirRoles.push('frontend');
    if (/^(?:back(?:end)?|api|server|services?|core)$/.test(leaf)) dirRoles.push('backend');
  }
  const commandMatches = commandRoles(inspected);
  if ((directJava || springOptions.length) && !commandMatches.includes('backend')) commandMatches.push('backend');
  const opaque = shell || /\b(?:concurrently|npm-run-all|run-p|run-s)\b/.test(inspected);
  const otherDir = /(?:&&|;|\|)\s*cd\s/.test(inspected);
  const multiRoles = opaque || otherDir ? [...new Set([...available, ...commandMatches])] : [...new Set([...dirRoles, ...commandMatches])];
  const selectedRoles = !command ? [] : multi
    ? (multiRoles.length ? multiRoles : available.length ? available : ['frontend'])
    : directJava || (springOptions.length && commandMatches.length === 1) ? ['backend']
      : cd && dirRoles.length === 1 ? dirRoles
        : cli ? [cli[0]] : commandMatches.length ? commandMatches
          : dirRoles.length === 1 ? dirRoles : available.length === 1 ? available
            : (/^node\b/.test(inspected) && available.includes('backend')) ? ['backend'] : ['frontend'];
  const activeRoles = [...new Set([...selectedRoles, ...Object.keys(writeback).filter(role => writeback[role]?.writable)])]
    .filter(role => rolePresence?.[role] !== 'absent');
  let finalCommand = command;
  const env = {};
  const localOverrideSupport = { frontend: 'none', backend: 'none' };
  const launchPorts = { frontendPort: null, backendPort: null };
  const configuredPorts = { ...launchPorts };
  const bindings = [];
  const envOverrideRoles = new Set();
  for (const role of activeRoles) {
    const suffix = rolePort[role];
    const custom = portNumber(project[`custom${suffix}`]);
    const springCLI = role === 'backend' && springOptions.length > 0;
    const sameRole = !multi && cli?.[0] === role && tokens;
    const rewritten = !multi && directJava && role === 'backend'
      ? rewriteJavaPort(tokens, javaIndex, custom ?? 1024, springCLI)
      : !springCLI && sameRole && rewrite(body, tokens, cli, pkg, custom ?? 1024);
    // Spring CLI options take precedence over SERVER_PORT. Never project a port
    // override if the command still carries the original Spring option.
    const lockedSpringPort = springCLI && !rewritten;
    const inlineAssignment = /^(?:env\s+)?[A-Za-z_]\w*=/.test(inspected);
    const envOnly = !lockedSpringPort && !inlineAssignment && !fixedRoles?.includes(role) && (multi || Boolean(detected.portEnvKeys?.[role]) ||
      /^(?:npm|pnpm|yarn|bun|node|mvnw?|\.\/mvnw|gradlew?|\.\/gradlew|java)\b/.test(inspected));
    const fileTarget = writeback[role]?.target;
    const support = fileTarget ? 'file-writeback' : writeback[role]?.supportKind === 'unsupported' ? 'unsupported' :
      rewritten ? 'cli+env' : envOnly ? 'env-only' : 'unsupported';
    localOverrideSupport[role] = support;
    const explicit = !multi && (cli?.[0] === role || commandMatches.includes(role))
      ? explicitCommandPort(pkg ? `${inspected} ${tokens?.slice(pkg.length).join(' ') || ''}` : body, role)
      : null;
    const base = fileTarget?.currentPort ?? (springCLI ? springPort : null) ?? explicit?.port ?? portNumber(detected[`detected${suffix}`]) ?? portNumber(project[`${role}Port`]);
    configuredPorts[`${role}Port`] = lockedSpringPort || fileTarget || support === 'unsupported' ? base : custom ?? base;
    if (!fileTarget && custom && isRoleOverridable(support)) {
      const other = role === 'frontend' ? 'backend' : 'frontend';
      const key = detected.portEnvKeys?.[role];
      const injected = [...keys[role]];
      if (activeRoles.length === 1) injected.push('PORT');
      if (isPortEnvKey(key) && (activeRoles.length === 1 ||
          (key !== 'PORT' && !keys[other].includes(key) && key !== detected.portEnvKeys?.[other]))) injected.push(key);
      for (const name of injected) env[name] = String(custom);
      if (rewritten) finalCommand = `${cd?.[0] || ''}${rewritten}`;
    }
    const envOverride = custom && support === 'env-only';
    const port = !fileTarget && custom && isRoleOverridable(support) && (rewritten || envOverride) ? custom : base;
    launchPorts[`${role}Port`] = port;
    const binding = { port, role, source: detected.portSources?.[role] || 'local', overridable: isRoleOverridable(support) };
    const lowConfidence = !envOverride && port === base && /^(?:Go|Rust) 默认$/.test(detected.portSources?.[role] || '');
    if (port && !lowConfidence) bindings.push(binding);
    if (envOverride) envOverrideRoles.add(role);
  }
  // Composite scripts can ignore injected keys. Only the overridden roles need
  // discovery; other roles keep their definite launch ports and preflight bindings.
  if (activeRoles.length > 1 && envOverrideRoles.size) {
    for (const role of activeRoles) {
      if (envOverrideRoles.has(role) || !bindings.some(binding => binding.role === role)) launchPorts[`${role}Port`] = null;
    }
  }
  const entryRole = activeRoles.includes('frontend') ? 'frontend' : 'backend';
  const entryPort = launchPorts[`${entryRole}Port`] ?? bindings.find(({ role }) => role === entryRole)?.port ?? null;
  return { command: finalCommand, env, activeRoles, bindings, launchPorts, entryPort,
    configuredPorts, localOverrideSupport, envPortOverride: envOverrideRoles.size > 0,
    overrideSupport: activeRoles.length === 1 ? localOverrideSupport[activeRoles[0]] : activeRoles.length ? 'env-only' : 'none' };
}

export const buildLocalPortOverrides = planLocalLaunch;

export function buildComposeLaunchPlan(project, inspected = project) {
  const portSupport = inspected.composePortSupport || { frontend: 'none', backend: 'none' };
  const env = {};
  for (const [role, suffix] of Object.entries(rolePort)) {
    const key = inspected.composePortEnvVars?.[role];
    const port = portNumber(project[`custom${suffix}`]);
    if (project.rolePresence?.[role] !== 'absent' && (portSupport[role] === 'env' || inspected.composeRuntimeOverrides?.[role]) && isPortEnvKey(key) && port) env[key] = String(port);
  }
  const effectivePorts = { frontendPort: null, backendPort: null, hostPorts: [] };
  const bindings = getEffectiveBindings({ ...project, ...inspected, launchMode: 'docker',
    composePortSupport: portSupport, frontendPort: inspected.frontendPort, backendPort: inspected.backendPort,
    detectedFrontendPort: inspected.frontendPort, detectedBackendPort: inspected.backendPort, hostPorts: inspected.hostPorts || [] });
  for (const { port, role } of bindings) {
    if (role in rolePort) effectivePorts[`${role}Port`] ??= port;
    if (!effectivePorts.hostPorts.includes(port)) effectivePorts.hostPorts.push(port);
  }
  const services = Object.fromEntries((inspected.parsedServices || []).map(service => {
    const role = Object.keys(rolePort).find(r => inspected[`${r}ServiceName`] === service.name);
    const primary = role && service.ports.find(p => !p.isDynamic && (p.host != null || p.envVar));
    return [service.name, service.ports.map(p => ({ host: p === primary ? effectivePorts[`${role}Port`] : p.host,
      container: p.container, hostIp: p.hostIp, protocol: p.protocol, isDynamic: p.isDynamic }))];
  }));
  return { composePath: project.composePath || '', overrideFile: inspected.overrideFile ?? project.overrideFile ?? project.composeOverride ?? project.composeOverrideFile ?? '',
    env, effectivePorts, portSupport, services, roleServices: { frontend: inspected.frontendServiceName, backend: inspected.backendServiceName } };
}