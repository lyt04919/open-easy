import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { detectDatabaseService } from './databaseHelper.js';
import { isPortEnvKey } from '../../shared/portConflictPlanner.js';

const composeCache = new Map();
const BASE_ENV_FILES = ['.env', '.env.local', '.env.development'];

function parseEnvRaw(raw, targetMap) {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const stripped = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = stripped.indexOf('=');
    if (eqIdx > 0) {
      const key = stripped.slice(0, eqIdx).trim();
      let val = stripped.slice(eqIdx + 1).trim();
      const quoted = val.match(/^(["'])(.*?)\1(?:\s+#.*)?$/);
      val = quoted ? quoted[2] : val.replace(/\s+#.*$/, '').trimEnd();
      if (/^[A-Za-z_]\w*$/.test(key)) targetMap[key] = val;
    }
  }
}

function getEnvSignature(dir, extraFiles = []) {
  const mtimes = [];
  const candidates = Array.from(new Set([...BASE_ENV_FILES, ...extraFiles]));
  for (const rel of candidates) {
    const p = path.isAbsolute(rel) ? rel : path.join(dir, rel);
    try {
      if (!fs.existsSync(p)) continue;
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      mtimes.push(`${p}:${st.mtimeMs}`);
    } catch {}
  }
  return mtimes.join('|');
}

function loadProjectEnvMap(dir, extraFiles = []) {
  const envMap = Object.create(null);
  let combinedRaw = '';
  const mtimes = [];
  const candidates = Array.from(new Set([...BASE_ENV_FILES, ...extraFiles]));

  for (const rel of candidates) {
    const p = path.isAbsolute(rel) ? rel : path.join(dir, rel);
    if (fs.existsSync(p)) {
      try {
        const st = fs.statSync(p);
        if (!st.isFile()) continue;
        mtimes.push(`${p}:${st.mtimeMs}`);
        const raw = fs.readFileSync(p, 'utf8');
        combinedRaw += '\n' + raw;
        parseEnvRaw(raw, envMap);
      } catch {}
    }
  }
  return { envMap, combinedRaw, signature: mtimes.join('|') };
}

const portValue = (value) => /^\d+$/.test(value) && +value > 0 && +value <= 65535 ? +value : null;

// Tokenize escapes first so the second dollar in $$VAR is never a reference.
function* interpolationTokens(raw) {
  const pattern = /\$\$|\$\{([A-Za-z_]\w*)(:?[-+?])?|\$([A-Za-z_]\w*)/g;
  for (let match; (match = pattern.exec(raw));) {
    const [prefix, braced, op, bare] = match;
    let end = pattern.lastIndex;
    let fallback = '';
    if (braced) {
      if (!op && raw[end] !== '}') continue;
      let depth = 1;
      for (; end < raw.length && depth; end++) {
        if (raw[end] === '{') depth++;
        else if (raw[end] === '}') depth--;
      }
      if (depth) continue;
      fallback = raw.slice(pattern.lastIndex, end - 1);
      pattern.lastIndex = end;
    }
    yield { start: match.index, end, key: braced || bare, op, fallback, escaped: prefix === '$$' };
  }
}

function* variableReferences(raw) {
  for (const { key, fallback } of interpolationTokens(raw)) {
    if (!key) continue;
    yield key;
    yield* variableReferences(fallback);
  }
}

function resolveValue(val, envMap) {
  const raw = String(val ?? '');
  let text = '';
  let unresolved = false;
  let cursor = 0;
  for (const { start, end, key, op, fallback, escaped } of interpolationTokens(raw)) {
    text += raw.slice(cursor, start);
    cursor = end;
    if (escaped) {
      text += '$';
      continue;
    }
    const value = Object.hasOwn(envMap, key) ? envMap[key] : undefined;
    const set = value !== undefined && (!op?.startsWith(':') || value !== '');
    if ((op?.endsWith('+') && set) || (op?.endsWith('-') && !set)) {
      const resolved = resolveValue(fallback, envMap);
      text += resolved.text;
      unresolved ||= resolved.unresolved;
    } else if (!op?.endsWith('+')) {
      text += set ? value : raw.slice(start, end);
      unresolved ||= !set;
    }
  }
  return { text: text + raw.slice(cursor), unresolved };
}

function interpolateValue(val, envMap) {
  return resolveValue(val, envMap).text;
}

function splitPortFields(raw) {
  const fields = [];
  let start = 0;
  let braces = 0;
  let brackets = 0;
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (char === '{') braces++;
    else if (char === '}') braces = Math.max(0, braces - 1);
    else if (char === '[') brackets++;
    else if (char === ']') brackets = Math.max(0, brackets - 1);
    else if (char === ':' && !braces && !brackets) {
      fields.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  return [...fields, raw.slice(start)];
}

export function normalizePortEntry(entry, envMap = {}) {
  if (entry == null) return null;
  const long = typeof entry === 'object' && !Array.isArray(entry);
  const raw = long ? JSON.stringify(entry) : String(entry).trim();
  const fields = long ? [] : splitPortFields(raw);
  const published = String(long ? entry.published ?? '' : fields.at(-2) ?? '');
  const targetProtocol = long ? String(entry.target ?? '') : fields.at(-1);
  const [target, protocol = 'tcp'] = targetProtocol.split('/');
  const hostIp = resolveValue(long ? entry.host_ip : fields.slice(0, -2).join(':'), envMap);
  const [token] = interpolationTokens(published);
  const envVar = token?.start === 0 && token.end === published.length && (!token.op || token.op.endsWith('-')) ? token.key || '' : '';
  const hostValue = resolveValue(published, envMap);
  const targetValue = resolveValue(target, envMap);
  const container = portValue(targetValue.text);
  if (container === null && !targetValue.unresolved) return null;
  return {
    host: portValue(hostValue.text), container, protocol: (long ? entry.protocol : protocol) === 'udp' ? 'udp' : 'tcp',
    hostIp: hostIp.text, raw, envVar, isDynamic: !published,
    unresolved: hostValue.unresolved || targetValue.unresolved || hostIp.unresolved
  };
}

function normalizeEnvironmentEntries(envField, envMap) {
  const entries = [];
  if (Array.isArray(envField)) {
    for (const item of envField) {
      if (item !== null && item !== undefined) {
        entries.push(interpolateValue(String(item), envMap));
      }
    }
  } else if (envField && typeof envField === 'object') {
    for (const [key, val] of Object.entries(envField)) {
      const resolvedVal = val === null || val === undefined ? '' : interpolateValue(String(val), envMap);
      entries.push(`${key}=${resolvedVal}`);
    }
  }
  return entries;
}

function collectServiceEnvFiles(svcDef) {
  if (!svcDef || !svcDef.env_file) return [];
  const rawList = Array.isArray(svcDef.env_file) ? svcDef.env_file : [svcDef.env_file];
  const out = [];
  for (const item of rawList) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) {
      out.push(item.path.trim());
    }
  }
  return out;
}

function inferTechStack(content, composeFilePath) {
  const lowerContent = content.toLowerCase();
  const lowerPath = composeFilePath.toLowerCase();

  if (lowerContent.includes('nuxt') || lowerPath.includes('nuxt') || lowerContent.includes('vue') || lowerPath.includes('vue')) {
    return 'Vue';
  }
  if (lowerContent.includes('next') || lowerPath.includes('next')) {
    return 'Next';
  }
  if (lowerContent.includes('react') || lowerPath.includes('react')) {
    return 'React';
  }
  if (lowerContent.includes('spring')) {
    return 'Spring';
  }
  if (
    lowerContent.includes('java') ||
    lowerContent.includes('maven') ||
    lowerContent.includes('gradle') ||
    lowerContent.includes('tomcat')
  ) {
    return 'Java';
  }
  if (
    lowerContent.includes('python') ||
    lowerContent.includes('flask') ||
    lowerContent.includes('fastapi') ||
    lowerContent.includes('django')
  ) {
    return 'Python';
  }
  if (lowerContent.includes('golang') || /\bgo[:\s/-]/.test(lowerContent)) {
    return 'Go';
  }
  if (lowerContent.includes('rust') || lowerContent.includes('cargo')) {
    return 'Rust';
  }
  if (lowerContent.includes('node') || lowerContent.includes('express') || lowerContent.includes('nestjs')) {
    return 'Node';
  }
  return 'Docker';
}

const middlewarePattern = /mysql|postgres|mariadb|redis|mongo|memcached|rabbitmq|kafka|elasticsearch|adminer|phpmyadmin|minio|mailhog|pgadmin/i;
const frontPattern = /front|web|(?:^|[-_])ui(?:$|[-_])|client|portal|dashboard|nuxt|next|vite|vue|react|nginx/i;
const backPattern = /backend|server|api|service|gateway|springboot|java|python|fastapi|django|flask|(?:^|[-_])go(?:$|[-_])|rust|nest|express|koa|rpc|graphql/i;

function classifyServices(services, databases) {
  for (const service of services) {
    const { name, image } = service;
    if (databases.some((db) => db.service === name) || middlewarePattern.test(`${name} ${image}`)) service.role = 'middleware';
    else if (frontPattern.test(name) && !backPattern.test(name)) service.role = 'frontend';
    else if (backPattern.test(name) && !frontPattern.test(name)) service.role = 'backend';
    else service.role = 'compose';
  }
}

export function resolveComposeOverride(composePath, overrideFile) {
  if (!composePath || !overrideFile || typeof overrideFile !== 'string') return '';
  try {
    const composeDir = path.resolve(path.dirname(composePath));
    const dir = fs.realpathSync(composeDir);
    const candidate = path.resolve(composeDir, overrideFile);
    if (fs.realpathSync(path.dirname(candidate)) !== dir || !fs.statSync(candidate).isFile()) return '';
    const real = fs.realpathSync(candidate);
    return path.dirname(real) === dir && real !== fs.realpathSync(composePath) ? real : '';
  } catch { return ''; }
}

function mergeDocuments(base, override, env) {
  const services = { ...base?.services };
  for (const [name, next] of Object.entries(override?.services || {})) {
    if (!next) continue;
    const prev = services[name] || {};
    const ports = new Map();
    for (const entry of [...(prev.ports || []), ...(next.ports || [])]) {
      const p = normalizePortEntry(entry, env);
      if (p) ports.set(JSON.stringify([p.hostIp, p.host ?? (p.unresolved ? p.raw : null), p.container, p.protocol]), entry);
    }
    const toEnv = (value) => Array.isArray(value) ? Object.fromEntries(value.map((entry) => {
      const i = String(entry).indexOf('=');
      return i < 0 ? [entry, null] : [entry.slice(0, i), entry.slice(i + 1)];
    })) : value;
    services[name] = { ...prev, ...next, ports: [...ports.values()],
      env_file: [...collectServiceEnvFiles(prev), ...collectServiceEnvFiles(next)],
      environment: { ...toEnv(prev.environment), ...toEnv(next.environment) } };
  }
  return { ...base, ...override, services };
}

function roleInfo(parsedServices, rawServices) {
  const info = { composePortSupport: {}, composePortEnvVars: {} };
  for (const role of ['frontend', 'backend']) {
    const candidates = parsedServices.filter((service) => service.role === role);
    const service = candidates.find((s) => s.ports.some((p) => p.host !== null || p.envVar)) || candidates[0];
    const mapping = service?.ports.find((p) => !p.isDynamic && (p.host !== null || p.envVar));
    const key = mapping?.envVar;
    let occurrences = 0;
    if (isPortEnvKey(key)) {
      for (const { name } of parsedServices) {
        for (const entry of rawServices?.[name]?.ports || []) {
          const long = typeof entry === 'object' && entry !== null;
          const fields = long ? [] : splitPortFields(String(entry));
          const values = long ? [entry.published, entry.target, entry.host_ip] : fields;
          for (const value of values) {
            for (const reference of variableReferences(String(value ?? ''))) {
              if (reference === key) occurrences++;
            }
          }
        }
      }
    }
    const safe = occurrences === 1 && mapping.container !== null;
    info[`${role}Port`] = mapping?.host ?? service?.ports.find((p) => p.host !== null)?.host ?? null;
    info[`${role}ServiceName`] = service?.name || '';
    info.composePortSupport[role] = safe ? 'env' : service?.ports.length ? 'fixed' : 'none';
    if (safe) info.composePortEnvVars[role] = key;
  }
  return info;
}

/**
 * Invalidates cached compose inspection entries for a compose file or project directory.
 * @param {string} composeFilePathOrDir
 */
export function invalidateComposeCache(composeFilePathOrDir) {
  if (!composeFilePathOrDir) {
    composeCache.clear();
    return;
  }
  const targetDir = composeFilePathOrDir.endsWith('.yml') || composeFilePathOrDir.endsWith('.yaml')
    ? path.dirname(composeFilePathOrDir)
    : composeFilePathOrDir;
  for (const key of composeCache.keys()) {
    const [base, override] = JSON.parse(key);
    if (base === composeFilePathOrDir || override === composeFilePathOrDir || path.dirname(base) === targetDir) {
      composeCache.delete(key);
    }
  }
}

/**
 * Parses docker-compose.yml via YAML 1.2 parser to extract services, ports, env vars,
 * pre-parsed databases, OrbStack domains, and inferred tech stack.
 */
export function inspectComposeFile(composeFilePath, { overrideFile = '' } = {}) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    return {
      services: [],
      serviceNames: [],
      parsedServices: [],
      hostPorts: [],
      tech: 'Docker',
      defaultUrl: 'http://localhost:3000',
      frontendPort: 3000,
      orbProjectName: '',
      orbLocalUrl: '',
      databases: []
    };
  }

  try {
    const dir = path.dirname(composeFilePath);
    overrideFile = resolveComposeOverride(composeFilePath, overrideFile);
    const key = JSON.stringify([composeFilePath, overrideFile]);
    const mtime = [composeFilePath, overrideFile].filter(Boolean).map((file) => {
      const stat = fs.statSync(file);
      return `${stat.mtimeMs}:${stat.size}`;
    }).join('|');
    const cached = composeCache.get(key);
    const runtimeSignature = (keys) => JSON.stringify(keys.map((name) => process.env[name]));
    if (cached?.mtime === mtime && getEnvSignature(dir, cached.extraEnvFiles) === cached.envSignature &&
        runtimeSignature(cached.runtimeKeys) === cached.runtimeSignature) return cached.data;

    const content = fs.readFileSync(composeFilePath, 'utf8');
    const overrideContent = overrideFile ? fs.readFileSync(overrideFile, 'utf8') : '';
    const parse = (raw) => {
      try { return YAML.parse(raw, { merge: true }); } catch { return null; }
    };
    let doc = parse(content);
    const overrideDoc = parse(overrideContent);
    const extraEnvFiles = [doc, overrideDoc].flatMap((item) => Object.values(item?.services || {}).flatMap(collectServiceEnvFiles));
    const { envMap, combinedRaw: rootEnvRaw, signature: envSignature } = loadProjectEnvMap(dir, extraEnvFiles);
    const runtimeKeys = [...new Set(variableReferences(content + '\n' + overrideContent))];
    const portEnv = Object.create(null);
    const dotenv = path.join(dir, '.env');
    if (fs.existsSync(dotenv)) parseEnvRaw(fs.readFileSync(dotenv, 'utf8'), portEnv);
    for (const name of runtimeKeys) if (process.env[name] !== undefined) portEnv[name] = process.env[name];
    if (overrideDoc) doc = mergeDocuments(doc, overrideDoc, portEnv);

    const parsedServices = [];
    if (doc && doc.services && typeof doc.services === 'object') {
      for (const [serviceName, svcDef] of Object.entries(doc.services)) {
        if (!serviceName || typeof svcDef !== 'object' || svcDef === null) continue;
        const ports = [];
        if (Array.isArray(svcDef.ports)) {
          for (const pEntry of svcDef.ports) {
            const normalized = normalizePortEntry(pEntry, portEnv);
            if (normalized) {
              ports.push(normalized);
            }
          }
        }

        const svcEnvFiles = collectServiceEnvFiles(svcDef);
        let svcLocalEnvMap = envMap;
        let svcEnvFileRaw = '';
        if (svcEnvFiles.length > 0) {
          const loaded = loadProjectEnvMap(dir, svcEnvFiles);
          svcLocalEnvMap = { ...envMap, ...loaded.envMap };
          svcEnvFileRaw = loaded.combinedRaw;
        }

        const environment = normalizeEnvironmentEntries(svcDef.environment, svcLocalEnvMap);
        const image = svcDef.image ? interpolateValue(String(svcDef.image), svcLocalEnvMap).trim() : '';

        parsedServices.push({
          name: serviceName,
          ports,
          environment,
          image,
          envFileRaw: svcEnvFileRaw
        });
      }
    } else if (!doc) {
      // Minimal fallback if YAML failed to parse cleanly
      const serviceBlockRegex = /^[ \t]{2,4}([a-zA-Z0-9_.-]+):/gm;
      let m;
      while ((m = serviceBlockRegex.exec(content)) !== null) {
        if (!['version', 'services', 'networks', 'volumes'].includes(m[1])) {
          parsedServices.push({ name: m[1], ports: [], environment: [], image: '', envFileRaw: '' });
        }
      }
    }

    const serviceNames = parsedServices.map((s) => s.name);
    const hostPorts = [...new Set(parsedServices.flatMap((s) => s.ports.map((p) => p.host)).filter((port) => port !== null))];

    let composeProjectName = '';
    if (doc && typeof doc.name === 'string' && doc.name.trim()) {
      composeProjectName = doc.name.trim().toLowerCase();
    } else {
      composeProjectName = path
        .basename(dir)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-');
    }

    const databases = [];
    for (const s of parsedServices) {
      const serviceEnv = s.environment.join('\n');
      const combinedEnvContent = `${serviceEnv}\n${s.envFileRaw || ''}\n${rootEnvRaw}`;
      const firstPort = s.ports[0]?.host || 0;
      const dbInfo = detectDatabaseService(s.name, firstPort, combinedEnvContent, composeProjectName, s.image);
      if (dbInfo && dbInfo.isDb) {
        databases.push({
          service: s.name,
          type: dbInfo.type,
          label: dbInfo.label,
          icon: dbInfo.icon,
          port: dbInfo.port || firstPort,
          user: dbInfo.user,
          password: dbInfo.password,
          database: dbInfo.database,
          uri: dbInfo.uri,
          jdbcUrl: dbInfo.jdbcUrl || '',
          isOrbDirect: dbInfo.isOrbDirect || false,
          defaultClient: dbInfo.defaultClient
        });
      }
    }

    const tech = inferTechStack(content + '\n' + overrideContent, composeFilePath);
    classifyServices(parsedServices, databases);
    const roles = roleInfo(parsedServices, doc?.services);
    for (const s of parsedServices) {
      delete s.envFileRaw;
      s.orbLocalUrl = `https://${s.name.toLowerCase()}.${composeProjectName}.orb.local`;
    }
    const primary = (roles.frontendServiceName || roles.backendServiceName || parsedServices.find((s) => s.role !== 'middleware')?.name || parsedServices[0]?.name || 'app').toLowerCase();
    const primaryPort = roles.frontendPort ?? roles.backendPort ?? parsedServices.find((s) => s.name.toLowerCase() === primary && s.role !== 'middleware')?.ports.find((p) => p.host !== null)?.host;
    const result = {
      services: serviceNames, serviceNames, parsedServices, hostPorts, tech, ...roles, overrideFile,
      defaultUrl: primaryPort ? `http://localhost:${primaryPort}` : '',
      orbProjectName: composeProjectName, orbLocalUrl: `https://${primary}.${composeProjectName}.orb.local`, databases
    };
    if (composeCache.size >= 128) composeCache.delete(composeCache.keys().next().value);
    composeCache.set(key, { mtime, extraEnvFiles, envSignature, runtimeKeys, runtimeSignature: runtimeSignature(runtimeKeys), data: result });
    return result;
  } catch (err) {
    return {
      services: [],
      serviceNames: [],
      parsedServices: [],
      hostPorts: [],
      tech: 'Docker',
      frontendPort: null,
      backendPort: null,
      defaultUrl: '',
      orbProjectName: '',
      orbLocalUrl: '',
      databases: [],
      error: err.message
    };
  }
}
