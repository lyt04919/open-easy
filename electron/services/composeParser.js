import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { detectDatabaseService } from './databaseHelper.js';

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
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      targetMap[key] = val;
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
  const envMap = {};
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

function interpolateValue(val, envMap) {
  if (typeof val !== 'string') return String(val ?? '');
  return val.replace(/\$\{([A-Za-z0-9_]+)(?::?[-?]?(.*?))?\}/g, (_, key, def) => {
    if (envMap[key] !== undefined && envMap[key] !== '') {
      return envMap[key];
    }
    return def !== undefined ? def : '';
  });
}

function normalizePortEntry(entry, envMap) {
  if (entry === null || entry === undefined) return null;

  if (typeof entry === 'object' && !Array.isArray(entry)) {
    const rawPub = entry.published !== undefined ? interpolateValue(String(entry.published), envMap) : '';
    const rawTarget = entry.target !== undefined ? interpolateValue(String(entry.target), envMap) : '';
    const hostPort = parseInt(rawPub, 10);
    const containerPort = parseInt(rawTarget, 10);
    if (!isNaN(hostPort) && hostPort > 0) {
      return {
        host: hostPort,
        container: isNaN(containerPort) ? hostPort : containerPort
      };
    }
    return null;
  }

  const interpolated = interpolateValue(String(entry), envMap);
  const cleanPort = interpolated.replace(/^[-\s"']+|["'\s]+$/g, '').split('/')[0];
  const parts = cleanPort.split(':');
  let hostPort = null;
  let containerPort = null;

  if (parts.length === 3) {
    hostPort = parseInt(parts[1], 10);
    containerPort = parseInt(parts[2], 10);
  } else if (parts.length === 2) {
    hostPort = parseInt(parts[0], 10);
    containerPort = parseInt(parts[1], 10);
  } else if (parts.length === 1 && /^\d+$/.test(parts[0])) {
    hostPort = parseInt(parts[0], 10);
    containerPort = hostPort;
  }

  if (hostPort !== null && !isNaN(hostPort) && hostPort > 0) {
    return {
      host: hostPort,
      container: isNaN(containerPort) ? hostPort : containerPort
    };
  }
  return null;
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

function pickFrontendPort(parsedServices, hostPorts) {
  const frontendKeywords = ['front', 'web', 'ui', 'client', 'app', 'portal', 'dashboard'];
  const backendKeywords = [
    'backend',
    'server',
    'api',
    'adminer',
    'db',
    'database',
    'mysql',
    'postgres',
    'redis',
    'gateway',
    'auth'
  ];

  for (const s of parsedServices) {
    const sName = s.name.toLowerCase();
    const isFrontend = frontendKeywords.some((kw) => sName.includes(kw));
    const isBackend = backendKeywords.some((kw) => sName.includes(kw));
    if (isFrontend && !isBackend && s.ports.length > 0) {
      return s.ports[0].host;
    }
  }

  for (const s of parsedServices) {
    const sName = s.name.toLowerCase();
    const isBackend = backendKeywords.some((kw) => sName.includes(kw));
    if (!isBackend && s.ports.length > 0) {
      return s.ports[0].host;
    }
  }

  const preferredWebPorts = [80, 5173, 3000, 8081, 2025, 90, 8080, 8000];
  for (const pref of preferredWebPorts) {
    if (hostPorts.includes(pref)) {
      return pref;
    }
  }

  return hostPorts[0] || 8080;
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
    if (key === composeFilePathOrDir || path.dirname(key) === targetDir) {
      composeCache.delete(key);
    }
  }
}

/**
 * Parses docker-compose.yml via YAML 1.2 parser to extract services, ports, env vars,
 * pre-parsed databases, OrbStack domains, and inferred tech stack.
 */
export function inspectComposeFile(composeFilePath) {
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
    const stats = fs.statSync(composeFilePath);
    const dir = path.dirname(composeFilePath);
    const cached = composeCache.get(composeFilePath);
    if (cached && cached.composeMtime === stats.mtimeMs) {
      const currentEnvSignature = getEnvSignature(dir, cached.extraEnvFiles);
      if (currentEnvSignature === cached.envSignature) {
        return cached.data;
      }
    }

    const content = fs.readFileSync(composeFilePath, 'utf8');

    let doc = null;
    try {
      doc = YAML.parse(content, { merge: true });
    } catch {
      doc = null;
    }

    const extraEnvFiles = [];
    if (doc && doc.services && typeof doc.services === 'object') {
      for (const svcDef of Object.values(doc.services)) {
        extraEnvFiles.push(...collectServiceEnvFiles(svcDef));
      }
    }

    const { envMap, combinedRaw: rootEnvRaw, signature: envSignature } = loadProjectEnvMap(dir, extraEnvFiles);

    const parsedServices = [];
    if (doc && doc.services && typeof doc.services === 'object') {
      for (const [serviceName, svcDef] of Object.entries(doc.services)) {
        if (!serviceName || typeof svcDef !== 'object' || svcDef === null) continue;
        const ports = [];
        if (Array.isArray(svcDef.ports)) {
          for (const pEntry of svcDef.ports) {
            const normalized = normalizePortEntry(pEntry, envMap);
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
    } else {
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
    const hostPorts = [];
    for (const s of parsedServices) {
      for (const p of s.ports) {
        if (!hostPorts.includes(p.host)) {
          hostPorts.push(p.host);
        }
      }
    }

    if (hostPorts.length === 0) {
      const portRegex = /-\s*["']?(?:[0-9.]+:)?(\$\{[^}]+\}|\d+)(?::\d+)?["']?/g;
      let pm;
      while ((pm = portRegex.exec(content)) !== null) {
        const interpolated = interpolateValue(pm[1], envMap);
        const numMatch = interpolated.match(/(\d+)/);
        if (numMatch) {
          const hp = parseInt(numMatch[1], 10);
          if (!hostPorts.includes(hp)) hostPorts.push(hp);
        }
      }
    }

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

    const tech = inferTechStack(content, composeFilePath);
    const frontendPort = pickFrontendPort(parsedServices, hostPorts);

    for (const s of parsedServices) {
      delete s.envFileRaw;
      s.orbLocalUrl = `https://${s.name.toLowerCase()}.${composeProjectName}.orb.local`;
    }

    let primaryServiceName = (parsedServices[0]?.name || 'app').toLowerCase();
    for (const s of parsedServices) {
      if (s.ports.some((p) => p.host === frontendPort)) {
        primaryServiceName = s.name.toLowerCase();
        break;
      }
    }
    const orbLocalUrl = `https://${primaryServiceName}.${composeProjectName}.orb.local`;

    const result = {
      services: serviceNames,
      serviceNames,
      parsedServices,
      hostPorts,
      tech,
      frontendPort,
      defaultUrl: `http://localhost:${frontendPort}`,
      orbProjectName: composeProjectName,
      orbLocalUrl,
      databases
    };
    composeCache.set(composeFilePath, { composeMtime: stats.mtimeMs, extraEnvFiles, envSignature, data: result });
    return result;
  } catch (err) {
    return {
      services: [],
      serviceNames: [],
      parsedServices: [],
      hostPorts: [],
      tech: 'Docker',
      frontendPort: 3000,
      defaultUrl: 'http://localhost:3000',
      orbProjectName: '',
      orbLocalUrl: '',
      databases: [],
      error: err.message
    };
  }
}
