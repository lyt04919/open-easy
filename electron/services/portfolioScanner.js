import fs from 'node:fs';
import path from 'node:path';
import { detectLocalProject } from './projectDetector.js';
import { inspectProjectCompose, inspectProjectPorts } from './projectPorts.js';
import { findProjectIdentity } from '../../shared/portConflictPlanner.js';
import { parseGitRemoteOrigin, parseGitHubUrl } from './githubMetadata.js';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'release',
  '.next',
  '.nuxt',
  '.cache',
  'vendor',
  'target',
  '__pycache__',
  'venv',
  '.venv',
  'Library',
  'Applications'
]);

function normalizePath(p) {
  if (!p || typeof p !== 'string') return '';
  try {
    return path.resolve(p).replace(/\/+$/, '');
  } catch {
    return p.trim().replace(/\/+$/, '');
  }
}

function findFirstAppBundle(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true }).slice(0, 60);
    for (const entry of entries) {
      if ((entry.isDirectory() || entry.isSymbolicLink()) && entry.name.endsWith('.app')) {
        return path.join(dirPath, entry.name);
      }
    }
    for (const sub of ['release', 'dist', 'build', 'out']) {
      const subDir = path.join(dirPath, sub);
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        const subEntries = fs.readdirSync(subDir, { withFileTypes: true }).slice(0, 30);
        for (const entry of subEntries) {
          if ((entry.isDirectory() || entry.isSymbolicLink()) && entry.name.endsWith('.app')) {
            return path.join(subDir, entry.name);
          }
        }
      }
    }
  } catch {}
  return '';
}

function detectNodePackageManager(dir) {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'))) return 'bun';
  return 'npm';
}

function formatNodeScriptCmd(pm, scriptName, args = '') {
  const suffix = args ? ` ${args}` : '';
  if (pm === 'npm') {
    return scriptName === 'start' ? `npm start${suffix}` : `npm run ${scriptName}${suffix}`;
  }
  if (pm === 'yarn') return `yarn ${scriptName}${suffix}`;
  return `${pm} ${scriptName}${suffix}`;
}

/**
 * Inspects a directory or `.app` bundle to determine if it is a desktop software project.
 * @param {string} dirPath
 * @returns {{ isApp: boolean, appPath: string, tech: string, launchCommand: string }}
 */
export function detectDesktopAppProject(dirPath) {
  const result = {
    isApp: false,
    appPath: '',
    tech: '',
    launchCommand: ''
  };
  if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath)) {
    return result;
  }

  if (dirPath.replace(/\/+$/, '').toLowerCase().endsWith('.app')) {
    return {
      isApp: true,
      appPath: dirPath.replace(/\/+$/, ''),
      tech: 'macOS App',
      launchCommand: ''
    };
  }

  try {
    const st = fs.statSync(dirPath);
    if (!st.isDirectory()) return result;

    const bundledApp = findFirstAppBundle(dirPath);
    if (bundledApp) {
      result.isApp = true;
      result.appPath = bundledApp;
      result.tech = 'macOS App';
    }

    const pkgPath = path.join(dirPath, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
        const pm = detectNodePackageManager(dirPath);
        if (deps['@tauri-apps/api'] || deps['@tauri-apps/cli']) {
          result.isApp = true;
          result.tech = 'Tauri';
          if (pkg?.scripts?.['tauri:dev']) result.launchCommand = formatNodeScriptCmd(pm, 'tauri:dev');
          else if (pkg?.scripts?.tauri) result.launchCommand = formatNodeScriptCmd(pm, 'tauri', 'dev');
        } else if (deps.electron || deps['electron-builder'] || deps['electron-forge']) {
          result.isApp = true;
          result.tech = 'Electron';
          if (pkg?.scripts?.dev) result.launchCommand = formatNodeScriptCmd(pm, 'dev');
          else if (pkg?.scripts?.start) result.launchCommand = formatNodeScriptCmd(pm, 'start');
        }
      } catch {}
    }

    if (fs.existsSync(path.join(dirPath, 'src-tauri', 'Cargo.toml'))) {
      result.isApp = true;
      result.tech = 'Tauri';
      if (!result.launchCommand) result.launchCommand = 'cargo tauri dev';
    }

    if (fs.existsSync(path.join(dirPath, 'Package.swift'))) {
      result.isApp = true;
      if (!result.tech) result.tech = 'Swift';
    } else {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true }).slice(0, 40);
      if (entries.some((e) => e.name.endsWith('.xcodeproj') || e.name.endsWith('.xcworkspace'))) {
        result.isApp = true;
        if (!result.tech) result.tech = 'Swift';
      }
    }
  } catch {}

  return result;
}

/**
 * Scans immediate subdirectories of a root workspace directory to discover projects,
 * desktop apps, and Git repositories with deduplication against existing Launcher and Portfolio items.
 * @param {string} rootDir
 * @param {{ existingProjects?: Array, existingPortfolioItems?: Array }} [options]
 */
export function scanWorkspaceDirectory(rootDir, { existingProjects = [], existingPortfolioItems = [] } = {}) {
  if (!rootDir || typeof rootDir !== 'string' || !fs.existsSync(rootDir)) {
    return { rootDir: rootDir || '', candidates: [] };
  }

  let st;
  try {
    st = fs.statSync(rootDir);
  } catch {
    return { rootDir, candidates: [] };
  }
  if (!st.isDirectory()) {
    return { rootDir, candidates: [] };
  }

  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name))
    .slice(0, 200);
  const candidates = [];

  for (const entry of entries) {
    const entryPath = path.join(rootDir, entry.name);
    const isAppBundle = entry.name.endsWith('.app');

    const desktopInfo = detectDesktopAppProject(entryPath);
    let detected;
    try {
      if (!fs.statSync(entryPath).isDirectory()) continue;
      detected = isAppBundle
        ? {
            projectDir: '',
            hasCompose: false,
            composePath: '',
            hasDevConfig: false,
            devCommand: '',
            tech: 'macOS App',
            frontendPort: null,
            defaultUrl: ''
          }
        : detectLocalProject(entryPath);
    } catch {
      continue;
    }

    const githubUrl = isAppBundle ? '' : parseGitRemoteOrigin(entryPath);
    if (!desktopInfo.isApp && !detected.tech && !detected.hasDevConfig && !detected.hasCompose &&
        !githubUrl && !fs.existsSync(path.join(entryPath, '.git'))) continue;
    const inspected =
      detected.hasCompose && detected.composePath
        ? inspectProjectCompose({ ...detected, composeOverride: detected.composeOverrides?.[0] })
        : null;

    let kind = 'service';
    if (isAppBundle || desktopInfo.isApp) {
      kind = 'app';
    } else if (detected.hasCompose || detected.hasDevConfig) {
      kind = 'service';
    } else if (githubUrl) {
      kind = 'github';
    }

    const resolvedTech =
      desktopInfo.isApp && desktopInfo.tech
        ? desktopInfo.tech
        : (inspected?.tech && inspected.tech !== 'Docker' ? inspected.tech : detected.tech) ||
          (kind === 'github' ? 'GitHub' : detected.hasCompose ? 'Docker' : '');

    const entryNorm = normalizePath(entryPath);
    const ghParsed = parseGitHubUrl(githubUrl);
    const identity = { projectDir: entryNorm, composePath: normalizePath(detected.composePath), appPath: normalizePath(desktopInfo.appPath) };
    const matchedLauncher = findProjectIdentity(existingProjects.filter(Boolean), identity);
    const config = matchedLauncher || { ...identity, composeOverride: detected.composeOverrides?.[0], devCommand: detected.devCommand };
    const ports = kind === 'service' ? inspectProjectPorts(config, detected, matchedLauncher ? undefined : inspected) : null;

    const alreadyInPortfolio = (existingPortfolioItems || []).some((item) => {
      if (!item) return false;
      if (matchedLauncher && item.linkedProjectId && item.linkedProjectId === matchedLauncher.id) return true;
      if (desktopInfo.appPath && normalizePath(item.appPath) === normalizePath(desktopInfo.appPath)) return true;
      if (!isAppBundle && findProjectIdentity([item], identity)) return true;
      if (ghParsed && item.kind === 'github') {
        const itemGh = parseGitHubUrl(item.githubUrl);
        if (itemGh && itemGh.fullName.toLowerCase() === ghParsed.fullName.toLowerCase()) return true;
      }
      return false;
    });

    const displayName = isAppBundle ? entry.name.replace(/\.app$/i, '') : entry.name;
    const launchCmd = desktopInfo.launchCommand || (kind === 'app' ? detected.devCommand || '' : '');
    const devCmd = kind === 'service' ? (detected.devCommand || '') : '';

    let description = '';
    if (kind === 'app') {
      description = isAppBundle ? `macOS 应用 (${entryPath})` : (launchCmd ? `桌面软件 (${launchCmd})` : `桌面项目 (${entryPath})`);
    } else if (kind === 'github') {
      description = githubUrl || entryPath;
    } else if (detected.hasCompose) {
      description = devCmd ? `Compose + 本地开发 (${devCmd})` : `Docker Compose (${resolvedTech})`;
    } else if (devCmd) {
      description = `本地开发 (${devCmd})`;
    } else {
      description = entryPath;
    }

    candidates.push({
      id: `scan_${displayName.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}_${candidates.length}`,
      name: displayName,
      kind,
      projectDir: isAppBundle ? '' : entryPath,
      composePath: detected.composePath || '',
      devCommand: devCmd,
      appPath: desktopInfo.appPath || '',
      launchCommand: launchCmd,
      githubUrl,
      tech: resolvedTech,
      ...ports?.projection,
      frontendPort: ports?.projection.frontendPort ?? null,
      backendPort: ports?.projection.backendPort ?? null,
      frontendUrl: ports?.frontendUrl || '',
      composeOverride: config.composeOverride || '',
      launchMode: config.launchMode || (config.composePath ? 'docker' : 'local'),
      customFrontendPort: matchedLauncher?.customFrontendPort,
      customBackendPort: matchedLauncher?.customBackendPort,
      hasCompose: Boolean(detected.hasCompose),
      inLauncher: Boolean(matchedLauncher),
      linkedProjectId: matchedLauncher?.id || '',
      alreadyInPortfolio,
      description
    });
  }

  candidates.sort((a, b) => {
    if (a.alreadyInPortfolio !== b.alreadyInPortfolio) {
      return a.alreadyInPortfolio ? 1 : -1;
    }
    return a.name.localeCompare(b.name);
  });

  return { rootDir, candidates };
}
