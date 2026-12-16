import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { detectProjectPorts, readPortConfig } from './portDetector.js';
import { shellQuoteArg } from './securityUtils.js';

const BASE_COMPOSE_FILES = [
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml'
];

const OVERRIDE_COMPOSE_FILES = [
  'docker-compose.dev.yml',
  'docker-compose.dev.yaml',
  'compose.dev.yml',
  'compose.dev.yaml',
  'docker-compose.override.yml',
  'compose.override.yml'
];

const DEV_SCRIPT_PRIORITY = ['dev', 'serve', 'start:dev', 'dev:server', 'start', 'preview', 'build'];
const FRONTEND_SUBDIRS = ['frontend', 'web', 'client', 'app'];
const ROOT_SHELL_SCRIPTS = ['一键启动.sh', 'start.sh', 'dev.sh', 'run.sh', 'dev-start.sh'];

function detectRootShellScripts(projectDir) {
  const found = [];
  for (const fileName of ROOT_SHELL_SCRIPTS) {
    const full = path.join(projectDir, fileName);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      found.push({
        name: fileName,
        raw: full,
        command: `bash "./${fileName}"`
      });
    }
  }
  if (found.length === 0) {
    try {
      const entries = fs.readdirSync(projectDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && /\.(?:sh|command)$/i.test(entry.name)) {
          found.push({
            name: entry.name,
            raw: path.join(projectDir, entry.name),
            command: `bash ${shellQuoteArg("./" + entry.name)}`
          });
        }
      }
    } catch {}
  }
  return found;
}

function inspectNodePackageDir(pkgDir, subDir = '', root = pkgDir) {
  const pkgPath = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(readPortConfig(root, pkgPath));
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
    const pm = detectPackageManager(pkgDir);
    const scriptNames = Object.keys(scripts);
    const prefix = subDir ? `cd ${/^[a-zA-Z0-9_-]+$/.test(subDir) ? subDir : shellQuoteArg(subDir)} && ` : '';

    const orderedNames = [
      ...DEV_SCRIPT_PRIORITY.filter((k) => scriptNames.includes(k)),
      ...scriptNames.filter((k) => !DEV_SCRIPT_PRIORITY.includes(k))
    ].slice(0, 6);

    const detectedScripts = orderedNames.map((name) => ({
      name: subDir ? `${subDir}:${name}` : name,
      raw: String(scripts[name] || ''),
      command: `${prefix}${formatPackageCommand(pm, name)}`
    }));

    const primaryScriptName = ['dev', 'serve', 'start:dev', 'dev:server', 'develop', 'start'].find((k) =>
      scriptNames.includes(k)
    ) || scriptNames.find((k) => !/^(build|lint|test|format|typecheck|check|prepare|postinstall|preinstall|clean)$/i.test(k));
    let devCommand = primaryScriptName ? `${prefix}${formatPackageCommand(pm, primaryScriptName)}` : '';
    if (!devCommand && typeof pkg.main === 'string' && pkg.main.trim()) {
      const mainFile = pkg.main.trim();
      if (fs.existsSync(path.join(pkgDir, mainFile))) {
        devCommand = `${prefix}node ${mainFile}`;
      }
    }
    const inferred = inferNodeStackAndPort(
      pkg,
      primaryScriptName ? String(scripts[primaryScriptName] || '') : ''
    );

    return {
      tech: inferred.tech,
      frontendPort: inferred.port,
      fixedPort: parsePortFromCommand(primaryScriptName ? scripts[primaryScriptName] : ''),
      defaultUrl: `http://localhost:${inferred.port}`,
      devCommand,
      hasDevConfig: Boolean(devCommand),
      detectedScripts
    };
  } catch {
    return null;
  }
}

function detectPackageManager(dir) {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'))) return 'bun';
  return 'npm';
}

function formatPackageCommand(pm, scriptName) {
  if (pm === 'npm') return `npm run ${scriptName}`;
  if (pm === 'yarn') return `yarn ${scriptName}`;
  return `${pm} ${scriptName}`;
}

function parsePortFromCommand(cmd = '') {
  const match =
    String(cmd).match(/(?:--port|-p)\s*=?\s*(\d{2,5})\b/i) ||
    String(cmd).match(/\bPORT\s*=\s*(\d{2,5})\b/);
  if (!match) return null;
  const p = parseInt(match[1], 10);
  return p > 0 && p <= 65535 ? p : null;
}

function inferNodeStackAndPort(pkg, primaryScriptBody = '') {
  const deps = {
    ...(pkg?.dependencies || {}),
    ...(pkg?.devDependencies || {})
  };
  const explicitPort = parsePortFromCommand(primaryScriptBody);

  if (deps.next) return { tech: 'Next.js', port: explicitPort || 3000 };
  if (deps.nuxt || deps.nuxt3) return { tech: 'Nuxt', port: explicitPort || 3000 };
  if (deps.astro) return { tech: 'Astro', port: explicitPort || 4321 };
  if (deps['@nestjs/core']) return { tech: 'NestJS', port: explicitPort || 3000 };
  if (deps.vite) {
    if (deps.vue) return { tech: 'Vue', port: explicitPort || 5173 };
    if (deps.react) return { tech: 'React', port: explicitPort || 5173 };
    return { tech: 'Vite', port: explicitPort || 5173 };
  }
  if (deps['@angular/core']) return { tech: 'Angular', port: explicitPort || 4200 };
  if (deps.vue || deps['@vue/cli-service']) return { tech: 'Vue', port: explicitPort || 8080 };
  if (deps.react || deps['react-scripts']) return { tech: 'React', port: explicitPort || 3000 };
  return { tech: 'Node.js', port: explicitPort || 3000 };
}

/**
 * Inspects a project directory (or compose/package file inside it) to discover
 * Docker Compose configs, dev override files, package manager scripts, and run commands.
 * @param {string} targetPath
 */
export function detectLocalProject(targetPath) {
  const result = detectLaunchConfig(targetPath);
  const ports = detectProjectPorts(result.projectDir);
  const backendOnly = Boolean(ports.backendDir && !ports.frontendDir);
  if (backendOnly || ['Python', 'Java', 'Go', 'Rust', 'NestJS'].includes(result.tech) && !ports.frontendDir) {
    result.backendPort = ports.detectedBackendPort;
    result.frontendPort = null;
  } else {
    result.frontendPort = ports.detectedFrontendPort ?? result.frontendPort;
    result.backendPort = ports.detectedBackendPort;
  }
  if (result.tech === 'HTML' && result.frontendPort) {
    ports.detectedFrontendPort ??= result.frontendPort;
    ports.frontendDir ||= '.';
  }
  const port = result.frontendPort ?? result.backendPort;
  result.defaultUrl = port ? `http://localhost:${port}` : '';
  return { ...result, ...ports };
}

function detectLaunchConfig(targetPath) {
  let projectDir = targetPath || '';
  let explicitCompose = '';

  if (projectDir && fs.existsSync(projectDir)) {
    const st = fs.statSync(projectDir);
    if (st.isFile()) {
      if (/\.ya?ml$/i.test(projectDir)) {
        explicitCompose = projectDir;
      }
      projectDir = path.dirname(projectDir);
    }
  }

  const result = {
    projectDir,
    hasCompose: false,
    composePath: '',
    composeOverrides: [],
    hasDevConfig: false,
    devCommand: '',
    detectedScripts: [],
    tech: '',
    frontendPort: null,
    defaultUrl: ''
  };

  if (!projectDir || !fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
    return result;
  }

  if (explicitCompose && fs.existsSync(explicitCompose)) {
    result.hasCompose = true;
    result.composePath = explicitCompose;
  } else {
    for (const file of BASE_COMPOSE_FILES) {
      const full = path.join(projectDir, file);
      if (fs.existsSync(full)) {
        result.hasCompose = true;
        result.composePath = full;
        break;
      }
    }
  }

  const baseName = result.composePath ? path.basename(result.composePath) : '';
  for (const ov of OVERRIDE_COMPOSE_FILES) {
    if (ov === baseName) continue;
    if (fs.existsSync(path.join(projectDir, ov))) {
      result.composeOverrides.push(ov);
    }
  }

  const rootShellScripts = detectRootShellScripts(projectDir);
  const startupScript = rootShellScripts.find(({ name }) => ROOT_SHELL_SCRIPTS.includes(name));
  const hasJar = ['', 'app'].some((sub) => {
    try {
      return fs.readdirSync(path.join(projectDir, sub), { withFileTypes: true })
        .some((entry) => entry.isFile() && /\.jar$/i.test(entry.name));
    } catch {
      return false;
    }
  });
  const isJavaSource = ['pom.xml', 'build.gradle', 'build.gradle.kts'].some((name) => fs.existsSync(path.join(projectDir, name)));
  if (isJavaSource) result.tech = 'Java';
  if (hasJar) {
    result.tech = 'Java';
    result.devCommand = startupScript?.command || '';
    result.hasDevConfig = Boolean(result.devCommand);
    result.detectedScripts = rootShellScripts;
    return result;
  }

  const rootNode = inspectNodePackageDir(projectDir);
  if (rootNode) {
    Object.assign(result, rootNode);
    if (rootShellScripts.length > 0) {
      result.detectedScripts = [...rootNode.detectedScripts, ...rootShellScripts].slice(0, 6);
    }
    return result;
  }

  // Python detection
  const managePy = path.join(projectDir, 'manage.py');
  const pyproject = path.join(projectDir, 'pyproject.toml');
  const reqTxt = path.join(projectDir, 'requirements.txt');
  if (fs.existsSync(managePy)) {
    result.tech = 'Python';
    result.devCommand = 'python3 manage.py runserver';
    result.hasDevConfig = true;
    result.frontendPort = 8000;
    result.fixedPort = 8000;
    result.defaultUrl = 'http://localhost:8000';
    return result;
  }
  if (fs.existsSync(pyproject) || fs.existsSync(reqTxt)) {
    const lowerMeta = `${readPortConfig(projectDir, pyproject)}\n${readPortConfig(projectDir, reqTxt)}`.toLowerCase();
    result.tech = 'Python';
    if (lowerMeta.includes('fastapi') || lowerMeta.includes('uvicorn')) {
      result.devCommand = 'uvicorn main:app --reload';
      result.frontendPort = 8000;
    } else if (fs.existsSync(path.join(projectDir, 'app.py'))) {
      result.devCommand = lowerMeta.includes('flask') ? 'flask run' : 'python3 app.py';
      result.frontendPort = 5000;
    } else if (fs.existsSync(path.join(projectDir, 'main.py'))) {
      result.devCommand = 'python3 main.py';
      result.frontendPort = 8000;
    } else {
      result.frontendPort = 8000;
    }
    result.hasDevConfig = Boolean(result.devCommand);
    result.defaultUrl = `http://localhost:${result.frontendPort}`;
    return result;
  }

  // Go detection
  if (fs.existsSync(path.join(projectDir, 'go.mod'))) {
    result.tech = 'Go';
    result.devCommand = 'go run .';
    result.hasDevConfig = true;
    result.frontendPort = 8080;
    result.defaultUrl = 'http://localhost:8080';
    return result;
  }

  // Rust detection
  if (fs.existsSync(path.join(projectDir, 'Cargo.toml'))) {
    result.tech = 'Rust';
    result.devCommand = 'cargo run';
    result.hasDevConfig = true;
    result.frontendPort = 8080;
    result.defaultUrl = 'http://localhost:8080';
    return result;
  }

  // Standalone Python entry file without requirements.txt / pyproject.toml
  for (const pyEntry of ['app.py', 'main.py', 'server.py']) {
    if (fs.existsSync(path.join(projectDir, pyEntry))) {
      result.tech = 'Python';
      result.devCommand = `python3 ${pyEntry}`;
      result.hasDevConfig = true;
      result.frontendPort = pyEntry === 'app.py' ? 5000 : 8000;
      result.defaultUrl = `http://localhost:${result.frontendPort}`;
      return result;
    }
  }

  // Fallback 1: Multi-service projects with Node frontend in a standard subdirectory
  for (const subDir of FRONTEND_SUBDIRS) {
    const subPath = path.join(projectDir, subDir);
    if (!fs.existsSync(subPath) || !fs.statSync(subPath).isDirectory()) continue;
    const subNode = inspectNodePackageDir(subPath, subDir, projectDir);
    if (subNode) {
      result.tech = subNode.tech;
      result.frontendPort = subNode.frontendPort;
      if (!startupScript) result.fixedPort = subNode.fixedPort;
      result.defaultUrl = subNode.defaultUrl;
      result.detectedScripts = [...rootShellScripts, ...subNode.detectedScripts].slice(0, 6);
      result.devCommand = startupScript?.command || subNode.devCommand;
      result.hasDevConfig = Boolean(result.devCommand);
      return result;
    }
  }

  // Fallback 1b: Any 1-level subdirectory containing package.json (e.g. study-companion/)
  try {
    const entries = fs.readdirSync(projectDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || entry.name.startsWith('_') || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
      const subPath = path.join(projectDir, entry.name);
      const subNode = inspectNodePackageDir(subPath, entry.name, projectDir);
      if (subNode) {
        result.tech = subNode.tech;
        result.frontendPort = subNode.frontendPort;
        if (!startupScript) result.fixedPort = subNode.fixedPort;
        result.defaultUrl = subNode.defaultUrl;
        result.detectedScripts = [...rootShellScripts, ...subNode.detectedScripts].slice(0, 6);
        result.devCommand = startupScript?.command || subNode.devCommand;
        result.hasDevConfig = Boolean(result.devCommand);
        return result;
      }
    }
  } catch {}

  if (startupScript) {
    result.detectedScripts = rootShellScripts;
    result.devCommand = startupScript.command;
    result.hasDevConfig = true;
    return result;
  }

  if (!result.hasCompose && !isJavaSource) {
    for (const webRoot of ['.', 'public', 'dist', 'frontend', 'web', 'client']) {
      try {
        if (!fs.statSync(path.join(projectDir, webRoot, 'index.html')).isFile()) continue;
      } catch {
        continue;
      }
      result.tech = 'HTML';
      result.devCommand = `python3 -m http.server 3000 --bind 127.0.0.1 --directory ${webRoot}`;
      result.hasDevConfig = true;
      result.frontendPort = 3000;
      result.fixedPort = 3000;
      result.defaultUrl = 'http://localhost:3000';
      return result;
    }
  }
  result.detectedScripts = rootShellScripts;

  // Fallback 4: Standalone Node.js entry file without package.json
  for (const jsEntry of ['server.js', 'app.js', 'index.js', 'main.js']) {
    if (fs.existsSync(path.join(projectDir, jsEntry))) {
      result.tech = 'Node.js';
      result.devCommand = `node ${jsEntry}`;
      result.hasDevConfig = true;
      result.frontendPort = 3000;
      result.defaultUrl = 'http://localhost:3000';
      return result;
    }
  }

  return result;
}

/**
 * Parses a docker-compose YAML file to inspect whether services declare image builds or develop.watch.
 * @param {string} composeFilePath
 * @returns {{ hasBuild: boolean, hasWatch: boolean }}
 */
export function detectComposeBuildInfo(composeFilePath) {
  if (!composeFilePath || !fs.existsSync(composeFilePath)) {
    return { hasBuild: false, hasWatch: false };
  }
  try {
    const content = fs.readFileSync(composeFilePath, 'utf8');
    const doc = YAML.parse(content, { merge: true });
    if (!doc || !doc.services || typeof doc.services !== 'object') {
      return { hasBuild: false, hasWatch: false };
    }
    let hasBuild = false;
    let hasWatch = false;
    for (const svc of Object.values(doc.services)) {
      if (!svc || typeof svc !== 'object') continue;
      if (svc.build) hasBuild = true;
      if (svc.develop && Array.isArray(svc.develop.watch) && svc.develop.watch.length > 0) {
        hasWatch = true;
      }
    }
    return { hasBuild, hasWatch };
  } catch {
    return { hasBuild: false, hasWatch: false };
  }
}

function getNewestMtimeRecursive(targetPath, depth = 0) {
  try {
    const st = fs.statSync(targetPath);
    let maxMtime = st.mtimeMs;
    if (st.isDirectory() && depth < 2) {
      const entries = fs.readdirSync(targetPath, { withFileTypes: true }).slice(0, 40);
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
        const childMax = getNewestMtimeRecursive(path.join(targetPath, entry.name), depth + 1);
        if (childMax > maxMtime) maxMtime = childMax;
      }
    }
    return maxMtime;
  } catch {
    return 0;
  }
}

/**
 * Checks whether a buildable Docker project's local source files or Git workspace changed since last build.
 * @param {string} projectDir
 * @param {{ gitDirty?: boolean, lastBuiltAt?: number, hasBuild?: boolean }} [options]
 * @returns {{ sourceChanged: boolean, reason: string }}
 */
export function checkSourceStale(projectDir, { gitDirty = false, lastBuiltAt = 0, hasBuild = false } = {}) {
  if (!hasBuild) {
    return { sourceChanged: false, reason: '' };
  }
  if (gitDirty) {
    return { sourceChanged: true, reason: '工作区存在未提交的代码改动' };
  }
  if (lastBuiltAt > 0 && projectDir && fs.existsSync(projectDir)) {
    const candidates = ['Dockerfile', 'dockerfile', 'package.json', 'src', 'app'];
    for (const rel of candidates) {
      const full = path.join(projectDir, rel);
      if (!fs.existsSync(full)) continue;
      const mtime = getNewestMtimeRecursive(full, 0);
      if (mtime > lastBuiltAt) {
        return { sourceChanged: true, reason: '源码或构建配置自上次构建后已更新' };
      }
    }
  }
  return { sourceChanged: false, reason: '' };
}
