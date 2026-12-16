import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { commandRoles } from '../../shared/portConflictPlanner.js';

const directories = {
  frontend: ['frontend', 'web', 'client', 'ui', 'admin', 'portal', 'app', 'apps/web', 'packages/web'],
  backend: ['backend', 'server', 'api', 'service', 'services', 'core', 'apps/api', 'packages/api']
};
const envKeys = {
  frontend: ['FRONTEND_PORT', 'WEB_PORT', 'CLIENT_PORT', 'VITE_PORT', 'NUXT_PORT', 'NEXT_PORT', 'DEV_PORT'],
  backend: ['BACKEND_PORT', 'SERVER_PORT', 'API_PORT', 'APP_PORT', 'SPRING_PORT']
};
const shellFiles = ['一键启动.sh', 'start.sh', 'dev.sh', 'run.sh', 'dev-start.sh'];
const envFiles = ['.env', '.env.development', '.env.local'];
const cache = new Map();
const maxBytes = 64 * 1024;

export function portNumber(value) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null;
}

function within(root, file) {
  const rel = path.relative(root, file);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export function readPortConfig(root, file) {
  let fd;
  try {
    const real = fs.realpathSync(file);
    if (!within(fs.realpathSync(root), real)) return '';
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > maxBytes) return '';
    fd = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const buffer = Buffer.alloc(stat.size + 1);
    const size = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return size > stat.size ? '' : buffer.toString('utf8', 0, size);
  } catch {
    return '';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function parseJson(raw) {
  try { return JSON.parse(raw) || {}; } catch { return {}; }
}
function parseYaml(raw) {
  try { return YAML.parse(raw, { merge: true }) || {}; } catch { return {}; }
}
function readEnv(read) {
  const values = Object.create(null);
  for (const file of envFiles) {
    for (const line of read(file).split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#]*))/);
      if (m) values[m[1]] = { value: (m[2] ?? m[3] ?? m[4]).trim(), file };
    }
  }
  return values;
}

function defaults(deps, script, read) {
  const choices = {};
  const has = (key, pattern) => deps[key] || pattern?.test(script);
  const front = [
    ['vite', /\bvite\b/, 5173, 'Vite'], ['next', /\bnext dev\b/, 3000, 'Next'],
    ['nuxt', /\b(?:nuxt|nuxi) dev\b/, 3000, 'Nuxt'], ['nuxt3', null, 3000, 'Nuxt'],
    ['astro', /\bastro dev\b/, 4321, 'Astro'], ['@angular/core', /\bng serve\b/, 4200, 'Angular'],
    ['@vue/cli-service', /\bvue-cli-service serve\b/, 8080, 'Vue CLI'], ['react-scripts', null, 3000, 'CRA']
  ].find(([key, pattern]) => has(key, pattern));
  if (front) choices.frontend = [front[2], front[3]];
  else if (read.exists('angular.json')) choices.frontend = [4200, 'Angular'];
  else {
    for (const [name, port, label] of [['vite', 5173, 'Vite'], ['nuxt', 3000, 'Nuxt'], ['astro', 4321, 'Astro']]) {
      if (['ts', 'js', 'mjs', 'cjs'].some((ext) => read.exists(`${name}.config.${ext}`))) {
        choices.frontend = [port, label];
        break;
      }
    }
  }
  const python = `${read('requirements.txt')}\n${read('pyproject.toml')}\n${read('app.py')}\n${read('main.py')}\n${read('server.py')}`;
  if (/spring-boot/i.test(`${read('pom.xml')}\n${read('build.gradle')}\n${read('build.gradle.kts')}`)) choices.backend = [8080, 'Spring Boot'];
  else if (read.exists('manage.py') || /\bdjango\b/i.test(python)) choices.backend = [8000, 'Django'];
  else if (/\b(?:fastapi|uvicorn)\b/i.test(python)) choices.backend = [8000, 'FastAPI/Uvicorn'];
  else if (/\bflask\b/i.test(python)) choices.backend = [5000, 'Flask'];
  else if (['@nestjs/core', 'express', 'fastify', 'koa'].some((key) => deps[key])) choices.backend = [3000, 'Node'];
  else if (read.exists('go.mod')) choices.backend = [null, 'Go'];
  else if (read.exists('Cargo.toml')) choices.backend = [null, 'Rust'];
  return choices;
}

function expressionPort(expression, env) {
  const value = String(expression ?? '').trim().replaceAll(/\bNumber\(\s*([^()]+)\s*\)/g, '$1');
  const variable = value.match(/^\$\{([A-Za-z_]\w*)(?::(?:-)?([^}]+))?\}$/) ||
    value.match(/(?:\b(?:env|process\.env)\.)([A-Za-z_]\w*)(?:\s*(?:\|\||\?\?)\s*(\d+))?/);
  const port = variable ? portNumber(env[variable[1]]?.value) ?? portNumber(variable[2]) : portNumber(value.replace(/^['"]|['"]$/g, ''));
  return port ? { port, key: variable?.[1] } : null;
}

export function explicitCommandPort(command, role, env = {}) {
  const flag = [...command.matchAll(/(?:^|\s)(?:--port|-p)(?:=|\s+)["']?(\d+|\$\{[^}]+\})(?=["'\s;&|]|$)/g)].at(-1);
  const assignment = [...command.matchAll(/(?:^|\s)([A-Z_]+)\s*=\s*["']?(\d+)(?=["'\s;&|]|$)/g)]
    .find((m) => m[1] === 'PORT' || envKeys[role].includes(m[1]));
  const positional = command.match(/(?:http\.server|manage\.py\s+runserver)\s+(?:[^\s]+:)?(\d+)(?=\s|$)/);
  return expressionPort(flag?.[1] ?? positional?.[1], env) ||
    (assignment && portNumber(assignment[2]) ? { port: Number(assignment[2]), key: assignment[1] } : null);
}

// Only read the requested object's direct port property; never execute JS/TS configs.
function jsConfigPort(raw, section) {
  const clean = raw.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (_, literal) => literal || '');
  const start = clean.match(new RegExp(`\\b${section}\\s*:\\s*\\{`));
  if (!start) return undefined;
  const body = clean.slice(start.index + start[0].length);
  let depth = 0;
  for (const part of body.matchAll(/(["'])(?:\\.|(?!\1).)*?\1|`[^`]*`|\bport\s*:|[{}()\[\]]/gs)) {
    const token = part[0];
    if (!depth && token.startsWith('port')) return body.slice(part.index + token.length).split(/[,;\n}]/, 1)[0];
    if ('{(['.includes(token)) depth++;
    if ('})]'.includes(token) && --depth < 0) break;
  }
  return undefined;
}

function frameworkConfig(role, read, env, framework) {
  const from = (file, expression) => {
    const result = expressionPort(expression, env);
    return result && { ...result, source: file };
  };
  if (role === 'frontend') {
    for (const [frameworkName, section] of [['vite', 'server'], ['nuxt', 'devServer'], ['astro', 'server']]) {
      for (const ext of ['ts', 'js', 'mjs', ...(frameworkName === 'vite' ? ['cjs'] : [])]) {
        const file = `${frameworkName}.config.${ext}`;
        const result = from(file, jsConfigPort(read(file), section));
        if (result) return result;
      }
    }
    const angular = parseJson(read('angular.json'));
    for (const project of Object.values(angular.projects || {})) {
      const result = from('angular.json', (project?.architect || project?.targets)?.serve?.options?.port);
      if (result) return result;
    }
  } else {
    const resource = 'src/main/resources/application';
    const extensions = ['properties', 'yml', 'yaml'];
    const spring = (file) => {
      const raw = read(file);
      if (file.endsWith('.properties')) {
        return { exists: read.exists(file), profile: raw.match(/^\s*spring\.profiles\.active\s*[:=]\s*([^#\r\n]+)/m)?.[1]?.trim(), port: raw.match(/^\s*server\.port\s*[:=]\s*([^#\r\n]+)/m)?.[1] };
      }
      const doc = parseYaml(raw);
      return { exists: read.exists(file), profile: doc.spring?.profiles?.active ?? doc['spring.profiles.active'], port: doc.server?.port ?? doc['server.port'] };
    };
    const primary = extensions.map((ext) => [`${resource}.${ext}`, spring(`${resource}.${ext}`)]);
    const profile = env.SPRING_PROFILES_ACTIVE?.value ?? primary.find(([, info]) => info.profile)?.[1].profile;
    const profiles = profile ? String(profile).split(',').map((p) => p.trim()).filter((p) => /^[\w-]+$/.test(p)) : primary.some(([, info]) => info.exists) ? [] : ['dev', 'local'];
    for (const [file, info] of [...profiles.flatMap((p) => extensions.map((ext) => [`${resource}-${p}.${ext}`, spring(`${resource}-${p}.${ext}`)])), ...primary]) {
      const result = from(file, info.port);
      if (result) return result;
    }
    for (const file of ['app.py', 'main.py', 'server.py']) {
      const result = from(file, read(file).match(/\b(?:uvicorn|app)\.run\([^)]*?\bport\s*=\s*(\d+)\b/s)?.[1]);
      if (result) return result;
    }
    const rocket = from('Rocket.toml', read('Rocket.toml').match(/^\s*port\s*=\s*(\d+)\s*(?:#.*)?$/m)?.[1]);
    if (rocket) return rocket;
    if (['Go', 'Rust'].includes(framework)) {
      for (const file of ['config.yaml', 'config.yml']) {
        const doc = parseYaml(read(file));
        const result = from(file, doc.port ?? doc.server?.port);
        if (result) return result;
      }
    }
  }
  return null;
}

function signature(file) {
  try {
    const stat = fs.statSync(file);
    return `${fs.realpathSync(file)}:${stat.mtimeMs}:${stat.size}`;
  } catch { return ''; }
}

export function detectProjectPorts(projectDir) {
  const result = {
    detectedFrontendPort: null, detectedBackendPort: null, frontendDir: '', backendDir: '',
    portSources: {}, portConfidence: { frontend: 'none', backend: 'none' }, portEnvKeys: {}
  };
  let root;
  try {
    root = fs.realpathSync(projectDir);
    if (!fs.statSync(root).isDirectory()) return result;
  } catch { return result; }
  const cached = cache.get(root);
  if (cached && Date.now() - cached.time < 5000 && [...cached.files].every(([file, sig]) => signature(file) === sig)) return structuredClone(cached.result);

  const files = new Map();
  const reads = new Map();
  const track = (file) => {
    if (!files.has(file)) files.set(file, signature(file));
    return files.get(file);
  };
  const reader = (dir) => Object.assign((name) => {
    const file = path.join(dir, name);
    if (!reads.has(file)) reads.set(file, track(file) ? readPortConfig(root, file) : '');
    return reads.get(file);
  }, { exists: (name) => {
    const file = path.join(dir, name);
    try { return Boolean(track(file)) && within(root, fs.realpathSync(file)) && fs.statSync(file).isFile(); } catch { return false; }
  } });
  const known = Object.values(directories).flat();
  let ordinary = [];
  try {
    ordinary = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'dist', 'build', 'target', 'vendor', 'src'].includes(e.name))
      .map((e) => e.name).sort();
  } catch {}
  track(root);
  const rootRead = reader(root);
  const rootEnv = readEnv(rootRead);
  const rootScripts = shellFiles.flatMap((file) => rootRead(file).split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line) && line.trim()).flatMap((line) => line.split(/&&|;|\|\|/).map((part) => [file, part])));
  const best = {};
  let scanned = 0;
  for (const sub of ['', ...new Set([...known, ...ordinary])]) {
    if (scanned >= 31) break;
    const dir = path.join(root, sub);
    try { if (!track(dir) || !within(root, fs.realpathSync(dir)) || !fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    scanned++;
    const read = reader(dir);
    const localEnv = sub ? readEnv(read) : rootEnv;
    const env = { ...rootEnv, ...localEnv };
    const pkg = parseJson(read('package.json'));
    const scriptKey = ['dev', 'serve', 'start:dev', 'dev:server', 'develop', 'start'].find((key) => typeof pkg.scripts?.[key] === 'string');
    const script = pkg.scripts?.[scriptKey] || '';
    const fallback = defaults({ ...pkg.dependencies, ...pkg.devDependencies }, script, read);
    const namedRole = Object.keys(directories).find((role) => directories[role].includes(sub));
    const configs = Object.fromEntries(Object.keys(directories).map((role) => [role, frameworkConfig(role, read, env, fallback.backend?.[1])]));
    const roles = new Set([...Object.keys(fallback), ...commandRoles(script), ...Object.keys(configs).filter((role) => configs[role])]);
    if (!roles.size && namedRole) roles.add(namedRole);
    if (!roles.size && (read.exists('app.py') || read.exists('main.py') || read.exists('server.py'))) roles.add('backend');
    if (!roles.size && read.exists('index.html')) roles.add('frontend');
    if (!roles.size && (script || pkg.main)) roles.add('frontend');
    if (!sub) for (const file of shellFiles) for (const role of commandRoles(read(file))) roles.add(role);
    const scripts = [...(script ? script.split(/&&|;|\|\|/).map((part) => ['package.json', part]) : []), ...rootScripts];
    for (const role of Object.keys(directories)) {
      const keys = [...envKeys[role], ...(roles.size === 1 && roles.has(role) ? ['PORT'] : [])];
      const envHit = [localEnv, rootEnv].flatMap((map) => [...envFiles].reverse().flatMap((file) =>
        keys.filter((key) => map[key]?.file === file).map((key) => ({ key, ...map[key] })))).find(({ value }) => portNumber(value));
      const cli = scripts.map(([file, body]) => {
        const detectedRoles = commandRoles(body);
        const explicit = explicitCommandPort(body, role, env);
        const qualified = explicit?.key && envKeys[role].includes(explicit.key);
        if (!qualified && (detectedRoles.length ? !detectedRoles.includes(role) : !(roles.size === 1 && roles.has(role) && (file === 'package.json' || !sub)))) return null;
        return explicit && { ...explicit, source: file, rootSource: file !== 'package.json' };
      }).find(Boolean);
      const def = fallback[role];
      const choices = [cli, configs[role], envHit && { port: portNumber(envHit.value), key: envHit.key, source: `${envHit.file} (${envHit.key})`, rootSource: !localEnv[envHit.key] }, def && { port: def[0], source: `${def[1]} 默认` }];
      const rank = choices.findIndex(Boolean);
      if (rank < 0) continue;
      const score = rank * 10 + (namedRole === role ? 0 : sub ? 2 : 1);
      if (best[role] !== undefined && best[role] <= score) continue;
      best[role] = score;
      const hit = choices[rank];
      result[role === 'frontend' ? 'detectedFrontendPort' : 'detectedBackendPort'] = hit.port;
      result[`${role}Dir`] = sub || '.';
      result.portSources[role] = sub && !hit.rootSource ? `${sub}/${hit.source}` : hit.source;
      result.portConfidence[role] = rank === 3 ? 'default' : 'explicit';
      if (hit.key || envHit?.key) result.portEnvKeys[role] = hit.key || envHit.key;
      else delete result.portEnvKeys[role];
    }
  }
  if (cache.size >= 128) cache.delete(cache.keys().next().value);
  cache.set(root, { time: Date.now(), files, result: structuredClone(result) });
  return result;
}
