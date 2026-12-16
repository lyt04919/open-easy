import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { findProjectIdentity } from '../../shared/portConflictPlanner.js';

const CONFIG_DIR = path.join(os.homedir(), '.open-easy');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export const ICON_SCHEME = 'open-easy-icon';
export const ICON_URI_PREFIX = `${ICON_SCHEME}://icon/`;

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/webp': '.webp',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico'
};

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

/**
 * Resolves an open-easy-icon:// URI safely inside iconsDir, blocking path traversal and unsupported file types.
 * @param {string} iconsDir
 * @param {string} requestUrl
 * @returns {{ filePath: string, mimeType: string } | null}
 */
export function resolveIconFile(iconsDir, requestUrl) {
  if (!iconsDir || typeof requestUrl !== 'string') return null;
  if (/(^|[/%\\])(\.\.|%2e%2e)/i.test(requestUrl)) {
    return null;
  }
  try {
    const url = new URL(requestUrl);
    if (url.protocol !== `${ICON_SCHEME}:`) return null;

    let rawName = '';
    if (url.pathname && url.pathname !== '/') {
      rawName = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } else if (url.hostname && url.hostname !== 'icon') {
      rawName = decodeURIComponent(url.hostname);
    }

    if (
      !rawName ||
      rawName.includes('/') ||
      rawName.includes('\\') ||
      rawName.includes('..') ||
      path.basename(rawName) !== rawName
    ) {
      return null;
    }

    const ext = path.extname(rawName).toLowerCase();
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) return null;

    const resolvedDir = path.resolve(iconsDir);
    const fullPath = path.resolve(resolvedDir, rawName);
    if (!fullPath.startsWith(resolvedDir + path.sep)) {
      return null;
    }

    return { filePath: fullPath, mimeType };
  } catch {
    return null;
  }
}

function normalizePathKey(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  try {
    return path.resolve(trimmed).replace(/\/+$/, '');
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function normalizeGitHubUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const s = rawInput.trim();
  if (!s) return '';
  const sshMatch = s.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    return `https://github.com/${sshMatch[1]}/${sshMatch[2]}`;
  }
  if (!s.includes(':') && !s.includes(' ') && !s.startsWith('/')) {
    const shortMatch = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
    if (shortMatch) {
      return `https://github.com/${shortMatch[1]}/${shortMatch[2]}`;
    }
  }
  const candidate = /^(?:www\.)?github\.com\//i.test(s) ? `https://${s}` : s;
  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (host === 'github.com' || host === 'www.github.com') {
      const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, '');
        if (owner && repo) {
          return `https://github.com/${owner}/${repo}`;
        }
      }
    }
  } catch {}
  return s;
}

function parsePortFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const url = new URL(rawUrl.trim());
    if (!url.port) return null;
    const p = Number(url.port);
    return Number.isInteger(p) && p > 0 && p <= 65535 ? p : null;
  } catch {
    return null;
  }
}

function normalizeGitHubKey(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const s = rawInput.trim();
  if (!s) return '';
  const sshMatch = s.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    return `${sshMatch[1]}/${sshMatch[2]}`.toLowerCase();
  }
  const shortMatch = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (shortMatch && !s.includes(':')) {
    return `${shortMatch[1]}/${shortMatch[2]}`.toLowerCase();
  }
  try {
    const url = new URL(s.startsWith('http://') || s.startsWith('https://') ? s : `https://${s}`);
    if (url.hostname.toLowerCase() !== 'github.com' && url.hostname.toLowerCase() !== 'www.github.com') {
      return '';
    }
    const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length < 2) return '';
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (!owner || !repo) return '';
    return `${owner}/${repo}`.toLowerCase();
  } catch {
    return '';
  }
}

const portFields = ['frontendPort', 'backendPort', 'customFrontendPort', 'customBackendPort', 'detectedFrontendPort', 'detectedBackendPort'];
export const PORT_WRITEBACK_COMMIT = Symbol('port writeback commit');
const authorityFields = [...portFields, 'portWritebackOrigins', 'projectType', 'frontendUrl', 'frontendUrlSource', 'projectDir', 'composePath', 'appPath', 'devCommand', 'composeOverride', 'launchMode', 'processMode', 'healthCheckUrl', 'readyTimeoutMs', 'middlewareServices'];
export const PORT_VALIDATION_ERROR = '端口号必须为 1–65535 的整数';

export function validatePorts(updates) {
  for (const key of portFields) {
    const port = updates?.[key];
    if (port != null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error(PORT_VALIDATION_ERROR);
  }
}

export function projectPortUrl(url, port) {
  if (!url) return port ? `http://localhost:${port}` : '';
  try {
    const endpoint = new URL(url);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) return url;
    if (!port) return '';
    endpoint.port = port;
    return endpoint.href.replace(/\/$/, url.endsWith('/') ? '/' : '');
  } catch { return url; }
}

function normalizePortUpdates(updates, previous = {}) {
  validatePorts(updates);
  for (const field of portFields) if (updates[field] === undefined) delete updates[field];
  for (const side of ['Frontend', 'Backend']) {
    const value = updates[`custom${side}Port`];
    if (value === undefined) {
      const previousCustom = previous[`custom${side}Port`];
      const legacy = `${side.toLowerCase()}Port`;
      if (previousCustom != null && updates[legacy] !== undefined) updates[legacy] = previousCustom;
      if (side === 'Frontend' && previousCustom != null && updates.frontendUrl !== undefined) {
        updates.frontendUrl = projectPortUrl(updates.frontendUrl, previousCustom);
      }
      continue;
    }
    const port = value ?? (updates[`detected${side}Port`] !== undefined ? updates[`detected${side}Port`] : previous[`detected${side}Port`]) ?? null;
    updates[`${side.toLowerCase()}Port`] = port;
    if (side !== 'Frontend') continue;
    const url = updates.frontendUrl ?? previous.frontendUrl ?? '';
    if (value !== null || (previous.customFrontendPort && (parsePortFromUrl(url) ?? (/^https:/i.test(url) ? 443 : /^http:/i.test(url) ? 80 : null)) === previous.customFrontendPort)) {
      updates.frontendUrl = projectPortUrl(url, port);
    }
  }
  return updates;
}

function originUpdates(updates, previous, token) {
  const clean = { ...updates };
  if (token !== PORT_WRITEBACK_COMMIT) delete clean.portWritebackOrigins;
  if (!Object.hasOwn(clean, 'portWritebackOrigins') && ['projectDir', 'linkedProjectId'].some(key =>
    clean[key] !== undefined && clean[key] !== previous?.[key]) && previous?.portWritebackOrigins) clean.portWritebackOrigins = {};
  return clean;
}

function mirrorAuthority(item, project) {
  let changed = false;
  for (const key of authorityFields) {
    if (project[key] === item[key]) continue;
    if (project[key] === undefined) delete item[key];
    else item[key] = project[key];
    changed = true;
  }
  return changed;
}

function isSamePortfolioItem(existing, incoming) {
  if (!existing || !incoming) return false;
  if (existing.id && incoming.id && existing.id === incoming.id) return true;
  if (existing.linkedProjectId && incoming.linkedProjectId && existing.linkedProjectId === incoming.linkedProjectId) {
    return true;
  }
  const appA = normalizePathKey(existing.appPath);
  const appB = normalizePathKey(incoming.appPath);
  if (appA && appB && appA === appB) return true;

  const exKind = existing.kind || 'service';
  const inKind = incoming.kind || 'service';
  const composeA = normalizePathKey(existing.composePath);
  const composeB = normalizePathKey(incoming.composePath);
  if (exKind === 'service' && inKind === 'service' && composeA && composeB && composeA === composeB) {
    return true;
  }

  const dirA = normalizePathKey(existing.projectDir);
  const dirB = normalizePathKey(incoming.projectDir);
  if (exKind === inKind && composeA === composeB && dirA && dirA === dirB) return true;

  if (exKind === 'github' && inKind === 'github') {
    const ghA = normalizeGitHubKey(existing.githubUrl);
    const ghB = normalizeGitHubKey(incoming.githubUrl);
    if (ghA && ghB && ghA === ghB) return true;
  }
  return false;
}

function isSameProject(existing, incoming) {
  if (!existing || !incoming) return false;
  if (existing.id && incoming.id && existing.id === incoming.id) return true;
  if (existing.composePath && incoming.composePath && existing.composePath === incoming.composePath) return true;
  if (existing.appPath && incoming.appPath && existing.appPath === incoming.appPath) return true;
  if (
    !existing.composePath &&
    !incoming.composePath &&
    existing.projectDir &&
    incoming.projectDir &&
    existing.projectDir === incoming.projectDir
  ) {
    return true;
  }
  return false;
}

// Default built-in projects initialized to empty array (clean onboarding experience)
const DEFAULT_PROJECTS = [];

export const DEFAULT_SETTINGS = {
  themeMode: 'system', // 'light' | 'dark' | 'system'
  defaultSection: 'launcher', // 'launcher' | 'portfolio'
  defaultView: 'launchpad', // 'launchpad' | 'list' | 'ports'
  preferredEditor: 'code',
  preferredTerminal: 'terminal',
  preferredShell: 'sh', // 'sh' | 'bash'
  autoLaunchBrowser: true,
  autoHealOrbStack: true,
  crashNotifications: true,
  pollInterval: 5000, // 3000 | 5000 | 10000
  openAtLogin: false,
  startHidden: false,
  globalShortcut: 'CommandOrControl+Shift+O'
};

class ConfigStore {
  constructor(filePath = CONFIG_FILE) {
    this.filePath = filePath;
    this.iconsDir = path.join(path.dirname(this.filePath), 'icons');
    this.readmesDir = path.join(path.dirname(this.filePath), 'readmes');
    this.data = {
      schemaVersion: 2,
      projects: [...DEFAULT_PROJECTS],
      portfolioItems: [],
      settings: { ...DEFAULT_SETTINGS }
    };
    this.load();
    this.savedConfig = JSON.stringify(this.data);
  }

  externalizeIcon(projectId, iconValue) {
    if (typeof iconValue !== 'string' || !iconValue.startsWith('data:image/')) {
      return iconValue;
    }
    const match = iconValue.match(/^data:(image\/[a-zA-Z0-9.+-]+)((?:;[^,]*)*),([\s\S]+)$/);
    if (!match) return iconValue;

    const mime = match[1].toLowerCase();
    const params = (match[2] || '').toLowerCase();
    const payload = match[3];
    const ext = MIME_TO_EXT[mime];
    if (!ext) return iconValue;

    try {
      const isBase64 = params.split(';').includes('base64');
      const buffer = isBase64
        ? Buffer.from(payload.replace(/\s+/g, ''), 'base64')
        : Buffer.from(decodeURIComponent(payload), 'utf8');
      if (!buffer || buffer.length === 0) return iconValue;

      const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 8);
      const safeId = String(projectId || 'icon').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'icon';
      const filename = `${safeId}-${hash}${ext}`;

      if (!fs.existsSync(this.iconsDir)) {
        fs.mkdirSync(this.iconsDir, { recursive: true });
      }
      const targetPath = path.join(this.iconsDir, filename);
      if (!fs.existsSync(targetPath)) {
        const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
        try {
          fs.writeFileSync(tmpPath, buffer);
          fs.renameSync(tmpPath, targetPath);
        } catch (writeErr) {
          if (fs.existsSync(tmpPath)) {
            try {
              fs.unlinkSync(tmpPath);
            } catch {}
          }
          throw writeErr;
        }
      }
      return `${ICON_URI_PREFIX}${filename}`;
    } catch {
      return iconValue;
    }
  }

  inlineIcon(iconValue) {
    if (typeof iconValue !== 'string' || !iconValue.startsWith(`${ICON_SCHEME}://`)) {
      return iconValue;
    }
    const resolved = resolveIconFile(this.iconsDir, iconValue);
    if (!resolved || !fs.existsSync(resolved.filePath)) {
      return iconValue;
    }
    try {
      const buffer = fs.readFileSync(resolved.filePath);
      return `data:${resolved.mimeType};base64,${buffer.toString('base64')}`;
    } catch {
      return iconValue;
    }
  }

  cleanupOrphanIcon(iconUri) {
    if (typeof iconUri !== 'string' || !iconUri.startsWith(`${ICON_SCHEME}://`)) {
      return;
    }
    const stillReferenced =
      (this.data.projects || []).some((p) => p && p.customIcon === iconUri) ||
      (this.data.portfolioItems || []).some((p) => p && p.customIcon === iconUri);
    if (stillReferenced) return;

    const resolved = resolveIconFile(this.iconsDir, iconUri);
    if (!resolved) return;
    try {
      if (fs.existsSync(resolved.filePath)) {
        fs.unlinkSync(resolved.filePath);
      }
    } catch {}
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch (parseErr) {
          const backupPath = `${this.filePath}.corrupt.${Date.now()}.bak`;
          try {
            fs.copyFileSync(this.filePath, backupPath);
          } catch {}
          console.warn(`[ConfigStore] Corrupted JSON backed up to ${backupPath}:`, parseErr.message);
          return;
        }
        if (parsed && (Array.isArray(parsed.projects) || Array.isArray(parsed.portfolioItems))) {
          let migrated = false;
          const loadedProjects = Array.isArray(parsed.projects) ? parsed.projects : [];
          const loadedPortfolio = Array.isArray(parsed.portfolioItems) ? parsed.portfolioItems : [];

          for (const p of loadedProjects) {
            if (p && typeof p.customIcon === 'string' && p.customIcon.startsWith('data:image/')) {
              const extUri = this.externalizeIcon(p.id, p.customIcon);
              if (extUri !== p.customIcon) {
                p.customIcon = extUri;
                migrated = true;
              }
            }
          }
          for (const item of loadedPortfolio) {
            if (item && typeof item.customIcon === 'string' && item.customIcon.startsWith('data:image/')) {
              const extUri = this.externalizeIcon(item.id || 'pf', item.customIcon);
              if (extUri !== item.customIcon) {
                item.customIcon = extUri;
                migrated = true;
              }
            }
          }

          this.data = {
            ...parsed,
            projects: loadedProjects,
            portfolioItems: loadedPortfolio,
            settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
          };

          const prevVersion = Number(parsed.schemaVersion || 1);
          if (prevVersion < 2) {
            const savedView = parsed.settings?.defaultView;
            if (!savedView || savedView === 'list' || savedView === 'bento') {
              this.data.settings.defaultView = 'launchpad';
            }
            this.data.schemaVersion = 2;
            migrated = true;
          } else {
            this.data.schemaVersion = prevVersion;
          }

          if (migrated) {
            this.save();
          }
        }
      } else {
        this.save();
      }
    } catch (err) {
      console.error('[ConfigStore] Failed to load config:', err);
    }
  }

  save() {
    let tmpPath = '';
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      const serialized = JSON.stringify(this.data, null, 2);
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      this.savedConfig = serialized;
    } catch (err) {
      console.error('[ConfigStore] Failed to save config:', err);
      if (tmpPath && fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {}
      }
      if (this.savedConfig) this.data = JSON.parse(this.savedConfig);
      throw new Error(`配置保存失败：${err.message}`);
    }
  }

  getProjects() {
    return this.data.projects || [];
  }

  getSettings() {
    return { ...DEFAULT_SETTINGS, ...(this.data.settings || {}) };
  }

  updateSettings(updates) {
    if (!this.data.settings) {
      this.data.settings = { ...DEFAULT_SETTINGS };
    }
    Object.assign(this.data.settings, updates);
    this.save();
    return this.data.settings;
  }

  updateProject(id, updates, token) {
    const proj = this.data.projects.find((p) => p.id === id);
    if (proj) {
      const prevIcon = proj.customIcon;
      const nextUpdates = normalizePortUpdates(originUpdates(updates, proj, token), proj);
      if ('customIcon' in nextUpdates && typeof nextUpdates.customIcon === 'string') {
        nextUpdates.customIcon = this.externalizeIcon(id, nextUpdates.customIcon);
      }
      this.commitPortConfig(() => {
        Object.assign(proj, nextUpdates);
        this._mirrorProject(proj);
      });
      if ('customIcon' in nextUpdates && prevIcon && prevIcon !== proj.customIcon) {
        try { this.cleanupOrphanIcon(prevIcon); } catch (err) { console.warn('[ConfigStore] Icon cleanup failed:', err.message); }
      }
      return proj;
    }
    return null;
  }

  commitPortConfig(mutate) {
    const backup = structuredClone(this.data);
    try { mutate(); this.save(); }
    catch (err) { this.data = backup; throw err; }
  }

  updateProjectTags(id, tags) {
    const proj = this.data.projects.find((p) => p.id === id);
    if (proj) {
      proj.tags = Array.isArray(tags) ? tags : [];
      this.save();
      return proj;
    }
    return null;
  }

  _mirrorProject(project) {
    for (const item of this.getPortfolioItems()) {
      if (item.linkedProjectId === project.id && mirrorAuthority(item, project)) item.updatedAt = Date.now();
    }
  }

  addProject(project) {
    const existingIndex = this.data.projects.findIndex((p) => isSameProject(p, project));
    const existing = this.data.projects[existingIndex];
    const incoming = normalizePortUpdates(originUpdates(project, existing), existing);
    if (existing?.id) incoming.id = existing.id;
    if (incoming && typeof incoming.customIcon === 'string') {
      incoming.customIcon = this.externalizeIcon(incoming.id, incoming.customIcon);
    }
    let prevIcon = null;
    if (existingIndex >= 0) {
      prevIcon = this.data.projects[existingIndex].customIcon;
      this.data.projects[existingIndex] = { ...this.data.projects[existingIndex], ...incoming };
    } else {
      this.data.projects.push(incoming);
    }
    this._mirrorProject(this.data.projects[existingIndex] || incoming);
    this.save();
    if (prevIcon && prevIcon !== incoming?.customIcon && existingIndex >= 0) {
      this.cleanupOrphanIcon(prevIcon);
    }
    return existingIndex >= 0 ? this.data.projects[existingIndex] : incoming;
  }

  removeProject(id) {
    const removed = this.data.projects.find((p) => p.id === id);
    this.data.projects = this.data.projects.filter((p) => p.id !== id);
    this.save();
    if (removed?.customIcon) {
      this.cleanupOrphanIcon(removed.customIcon);
    }
    return true;
  }

  reorderProjects(orderedIds = []) {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return this.getProjects();
    }
    const projects = this.getProjects();
    const byId = new Map(projects.map((p) => [p.id, p]));
    const reordered = [];
    for (const id of orderedIds) {
      const item = byId.get(id);
      if (item) {
        reordered.push(item);
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) {
      reordered.push(leftover);
    }
    this.data.projects = reordered;
    this.save();
    return this.data.projects;
  }

  getWindowBounds() {
    const b = this.data.windowBounds;
    if (!b || typeof b !== 'object') return null;
    if (typeof b.width !== 'number' || typeof b.height !== 'number') return null;
    return b;
  }

  saveWindowBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return null;
    const width = Math.max(780, Math.round(Number(bounds.width) || 880));
    const height = Math.max(540, Math.round(Number(bounds.height) || 620));
    const saved = { width, height };
    if (typeof bounds.x === 'number' && !isNaN(bounds.x)) saved.x = Math.round(bounds.x);
    if (typeof bounds.y === 'number' && !isNaN(bounds.y)) saved.y = Math.round(bounds.y);
    this.data.windowBounds = saved;
    try {
      this.save();
    } catch {
      return null;
    }
    return saved;
  }

  getPortfolioItems() {
    if (!Array.isArray(this.data.portfolioItems)) {
      this.data.portfolioItems = [];
    }
    return this.data.portfolioItems;
  }

  _mergePortfolioItemInternal(rawItem) {
    if (!Array.isArray(this.data.portfolioItems)) {
      this.data.portfolioItems = [];
    }
    const existingIndex = this.data.portfolioItems.findIndex((item) => isSamePortfolioItem(item, rawItem));
    const existing = existingIndex >= 0 ? this.data.portfolioItems[existingIndex] : null;
    const incoming = originUpdates(rawItem, existing);
    const now = Date.now();
    const id = existing?.id || incoming.id || `pf_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    incoming.id = id;
    if (typeof incoming.githubUrl === 'string' && incoming.githubUrl.trim()) {
      incoming.githubUrl = normalizeGitHubUrl(incoming.githubUrl);
    }
    if (
      (incoming.kind || existing?.kind || 'service') === 'service' &&
      !incoming.linkedProjectId &&
      !existing?.linkedProjectId &&
      typeof incoming.frontendUrl === 'string' &&
      incoming.frontendUrl.trim() &&
      incoming.customFrontendPort === undefined && incoming.frontendPort === undefined
    ) {
      const parsedPort = parsePortFromUrl(incoming.frontendUrl);
      if (parsedPort) incoming.frontendPort = parsedPort;
    }
    normalizePortUpdates(incoming, existing || {});
    const authority = this.data.projects.find((p) => p.id === (incoming.linkedProjectId ?? existing?.linkedProjectId));
    if (typeof incoming.customIcon === 'string') {
      incoming.customIcon = this.externalizeIcon(id, incoming.customIcon);
    }
    if (typeof incoming.readme === 'string') {
      if (incoming.readme.trim()) {
        this.writeReadmeFile(id, incoming.readme);
        incoming.hasReadmeCache = true;
      }
      delete incoming.readme;
    }

    if (existing) {
      const prevIcon = existing.customIcon;
      const merged = {
        ...existing,
        ...incoming,
        id,
        tags: Array.isArray(incoming.tags) ? incoming.tags : (existing.tags || []),
        createdAt: existing.createdAt || incoming.createdAt || now,
        updatedAt: now
      };
      if (authority) mirrorAuthority(merged, authority);
      this.data.portfolioItems[existingIndex] = merged;
      return { item: merged, isUpdate: true, prevIcon };
    }

    const created = {
      kind: 'service',
      tags: [],
      pinned: false,
      ...incoming,
      id,
      createdAt: incoming.createdAt || now,
      updatedAt: now
    };
    if (authority) mirrorAuthority(created, authority);
    this.data.portfolioItems.push(created);
    return { item: created, isUpdate: false, prevIcon: null };
  }

  addPortfolioItem(item) {
    const { item: saved, prevIcon } = this._mergePortfolioItemInternal(item);
    this.save();
    if (prevIcon && prevIcon !== saved?.customIcon) {
      this.cleanupOrphanIcon(prevIcon);
    }
    return saved;
  }

  addPortfolioItemsBatch(items = []) {
    if (!Array.isArray(items) || items.length === 0) {
      return { addedCount: 0, updatedCount: 0, items: this.getPortfolioItems() };
    }
    items.forEach(validatePorts);
    let addedCount = 0;
    let updatedCount = 0;
    const replacedIcons = [];

    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const res = this._mergePortfolioItemInternal(raw);
      if (res.isUpdate) updatedCount++;
      else addedCount++;
      if (res.prevIcon && res.prevIcon !== res.item?.customIcon) {
        replacedIcons.push(res.prevIcon);
      }
    }

    this.save();
    for (const iconUri of replacedIcons) {
      this.cleanupOrphanIcon(iconUri);
    }
    return { addedCount, updatedCount, items: this.getPortfolioItems() };
  }

  updatePortfolioItem(id, updates, token) {
    const list = this.getPortfolioItems();
    const item = list.find((p) => p.id === id);
    if (!item) return null;
    const prevIcon = item.customIcon;
    const nextUpdates = originUpdates(updates, item, token);
    validatePorts(nextUpdates);
    const authority = this.data.projects.find((p) => p.id === (nextUpdates.linkedProjectId === undefined ? item.linkedProjectId : nextUpdates.linkedProjectId));
    const wasLinked = this.data.projects.some((p) => p.id === item.linkedProjectId);
    if ('githubUrl' in nextUpdates && typeof nextUpdates.githubUrl === 'string') {
      nextUpdates.githubUrl = normalizeGitHubUrl(nextUpdates.githubUrl);
    }
    if (
      'frontendUrl' in nextUpdates &&
      typeof nextUpdates.frontendUrl === 'string' &&
      nextUpdates.frontendPort === undefined && nextUpdates.customFrontendPort === undefined &&
      (nextUpdates.kind || item.kind || 'service') === 'service' && !authority
    ) {
      const parsedPort = parsePortFromUrl(nextUpdates.frontendUrl);
      if (parsedPort) nextUpdates.frontendPort = parsedPort;
    }
    if ('customIcon' in nextUpdates && typeof nextUpdates.customIcon === 'string') {
      nextUpdates.customIcon = this.externalizeIcon(id, nextUpdates.customIcon);
    }
    this.commitPortConfig(() => {
      if (authority) {
        const forwarded = {};
        if (wasLinked && authority.id === item.linkedProjectId) {
          for (const key of authorityFields) if (nextUpdates[key] !== undefined) forwarded[key] = nextUpdates[key];
        } else {
          for (const key of ['customFrontendPort', 'customBackendPort']) {
            if (authority[key] === undefined && item[key] !== undefined) forwarded[key] = item[key];
          }
        }
        Object.assign(authority, normalizePortUpdates(forwarded, authority));
        Object.assign(item, nextUpdates, { updatedAt: Date.now() });
        this._mirrorProject(authority);
      } else {
        Object.assign(item, normalizePortUpdates(nextUpdates, item), { updatedAt: Date.now() });
      }
    });
    if ('customIcon' in nextUpdates && prevIcon && prevIcon !== item.customIcon) {
      try { this.cleanupOrphanIcon(prevIcon); } catch (err) { console.warn('[ConfigStore] Icon cleanup failed:', err.message); }
    }
    if (!authority) return item;
    return {
      ...item,
      frontendPort: authority.customFrontendPort ?? authority.detectedFrontendPort ?? authority.frontendPort ?? null,
      backendPort: authority.customBackendPort ?? authority.detectedBackendPort ?? authority.backendPort ?? null
    };
  }

  _getReadmeFilePath(itemId) {
    if (!itemId) return null;
    const safeId = String(itemId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    if (!safeId) return null;
    return path.join(this.readmesDir, `${safeId}.md`);
  }

  writeReadmeFile(itemId, content) {
    if (typeof content !== 'string' || !content.trim()) return false;
    const targetPath = this._getReadmeFilePath(itemId);
    if (!targetPath) return false;
    try {
      if (!fs.existsSync(this.readmesDir)) {
        fs.mkdirSync(this.readmesDir, { recursive: true });
      }
      const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, content, 'utf8');
      fs.renameSync(tmpPath, targetPath);
      return true;
    } catch {
      return false;
    }
  }

  deletePortfolioReadme(itemId) {
    const targetPath = this._getReadmeFilePath(itemId);
    if (!targetPath) return;
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    } catch {
      // ignore cleanup errors
    }
  }

  getPortfolioReadme(itemId) {
    const item = this.getPortfolioItems().find((p) => p.id === itemId);
    const targetPath = this._getReadmeFilePath(itemId);
    if (targetPath && fs.existsSync(targetPath)) {
      try {
        const content = fs.readFileSync(targetPath, 'utf8');
        if (content && content.trim()) {
          return {
            ok: true,
            content,
            source: item?.readmeSource || 'github',
            fetchedAt: item?.readmeFetchedAt || null,
            cached: true
          };
        }
      } catch {
        // fall through
      }
    }
    // Migrate legacy inline readme from config.json if present
    if (item && typeof item.readme === 'string' && item.readme.trim()) {
      const legacy = item.readme;
      if (this.writeReadmeFile(itemId, legacy)) {
        delete item.readme;
        item.hasReadmeCache = true;
        this.save();
      }
      return {
        ok: true,
        content: legacy,
        source: item.readmeSource || 'github',
        fetchedAt: item.readmeFetchedAt || null,
        cached: true
      };
    }
    return null;
  }

  savePortfolioReadme(itemId, content, source = 'github', fetchedAt = Date.now()) {
    if (!itemId || typeof content !== 'string' || !content.trim()) return false;
    const ok = this.writeReadmeFile(itemId, content);
    if (!ok) return false;
    const item = this.getPortfolioItems().find((p) => p.id === itemId);
    if (item) {
      delete item.readme;
      item.hasReadmeCache = true;
      item.readmeSource = source || 'github';
      item.readmeFetchedAt = fetchedAt || Date.now();
      this.save();
    }
    return true;
  }

  clearPortfolioReadme(itemId) {
    if (!itemId) return false;
    const item = this.getPortfolioItems().find((p) => p.id === itemId);
    if (item) {
      delete item.readme;
      item.hasReadmeCache = false;
      item.readmeSource = '';
      item.readmeFetchedAt = null;
      this.save();
    }
    this.deletePortfolioReadme(itemId);
    return true;
  }

  _getDirStats(dirPath) {
    if (!dirPath || !fs.existsSync(dirPath)) {
      return { count: 0, bytes: 0 };
    }
    let count = 0;
    let bytes = 0;
    try {
      const entries = fs.readdirSync(dirPath);
      for (const entry of entries) {
        try {
          const st = fs.statSync(path.join(dirPath, entry));
          if (st.isFile()) {
            count++;
            bytes += st.size;
          }
        } catch {
          // ignore unreadable entries
        }
      }
    } catch {
      // ignore directory read error
    }
    return { count, bytes };
  }

  getStorageSummary() {
    const iconStats = this._getDirStats(this.iconsDir);
    const readmeStats = this._getDirStats(this.readmesDir);
    const portfolioItems = this.getPortfolioItems();
    return {
      configPath: this.filePath,
      launcherCount: this.getProjects().length,
      portfolioCount: portfolioItems.length,
      iconCount: iconStats.count,
      iconBytes: iconStats.bytes,
      readmeCount: readmeStats.count,
      readmeBytes: readmeStats.bytes,
      manualReadmeCount: portfolioItems.filter((p) => p.hasReadmeCache && p.readmeSource === 'manual').length,
      cachedReadmeCount: portfolioItems.filter((p) => p.hasReadmeCache && p.readmeSource !== 'manual').length
    };
  }

  clearCachedReadmes() {
    const items = this.getPortfolioItems();
    let clearedCount = 0;
    let keptManualCount = 0;
    let changed = false;
    const keepFiles = new Set();

    for (const item of items) {
      if (item.hasReadmeCache && item.readmeSource === 'manual') {
        keptManualCount++;
        const manualPath = this._getReadmeFilePath(item.id);
        if (manualPath) keepFiles.add(path.basename(manualPath));
        continue;
      }
      const targetPath = this._getReadmeFilePath(item.id);
      const fileExisted = Boolean(targetPath && fs.existsSync(targetPath));
      const hadCache = Boolean(fileExisted || item.hasReadmeCache);
      if (hadCache || item.readme || item.readmeSource || item.readmeFetchedAt) {
        delete item.readme;
        item.hasReadmeCache = false;
        item.readmeSource = '';
        item.readmeFetchedAt = null;
        if (hadCache) {
          clearedCount++;
        }
        changed = true;
      }
    }

    if (changed) this.save();
    if (fs.existsSync(this.readmesDir)) {
      try {
        for (const file of fs.readdirSync(this.readmesDir)) {
          if (!keepFiles.has(file) && file.endsWith('.md')) {
            const fullPath = path.join(this.readmesDir, file);
            try {
              if (fs.statSync(fullPath).isFile()) {
                fs.unlinkSync(fullPath);
              }
            } catch {
              // ignore orphan delete error
            }
          }
        }
      } catch {
        // ignore readmesDir scan error
      }
    }

    return { clearedCount, keptManualCount };
  }

  removePortfolioItem(id) {
    const list = this.getPortfolioItems();
    const removed = list.find((p) => p.id === id);
    this.data.portfolioItems = list.filter((p) => p.id !== id);
    this.save();
    if (removed?.customIcon) {
      this.cleanupOrphanIcon(removed.customIcon);
    }
    this.deletePortfolioReadme(id);
    return true;
  }

  reorderPortfolioItems(orderedIds = []) {
    const items = this.getPortfolioItems();
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return items;
    }
    const byId = new Map(items.map((p) => [p.id, p]));
    const reordered = [];
    for (const id of orderedIds) {
      const item = byId.get(id);
      if (item) {
        reordered.push(item);
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) {
      reordered.push(leftover);
    }
    this.data.portfolioItems = reordered;
    this.save();
    return this.data.portfolioItems;
  }

  syncLauncherProjectsToPortfolio() {
    const projects = this.getProjects();
    const portfolio = this.getPortfolioItems();
    let addedCount = 0;
    let linkedCount = 0;
    let dirty = false;

    for (const proj of projects) {
      if (!proj) continue;
      const matched = findProjectIdentity(portfolio.filter((item) => item &&
        (item.linkedProjectId === proj.id || ((item.kind || 'service') === 'service' && !projects.some((p) => p.id === item.linkedProjectId)))),
      proj, { linkedId: proj.id });

      if (matched) {
        let changed = false;
        if (matched.linkedProjectId !== proj.id) {
          matched.linkedProjectId = proj.id;
          changed = true;
        }
        changed = mirrorAuthority(matched, proj) || changed;
        this._mirrorProject(proj);
        if (changed) {
          matched.updatedAt = Date.now();
          dirty = true;
        }
        linkedCount++;
      } else {
        const now = Date.now();
        const newId = `pf_${proj.id || now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const created = {
          id: newId,
          kind: 'service',
          linkedProjectId: proj.id,
          name: proj.name || '未命名项目',
          description: proj.description || '',
          tech: proj.tech || 'Docker',
          customTech: proj.customTech || null,
          customIcon: proj.customIcon || null,
          customEmoji: proj.customEmoji || null,
          customBgGradient: proj.customBgGradient || null,
          tags: Array.isArray(proj.tags) ? [...proj.tags] : [],
          pinned: false,
          projectDir: proj.projectDir || '',
          composePath: proj.composePath || '',
          devCommand: proj.devCommand || '',
          frontendPort: proj.frontendPort || null,
          frontendUrl: proj.frontendUrl || '',
          createdAt: now,
          updatedAt: now
        };
        mirrorAuthority(created, proj);
        portfolio.push(created);
        addedCount++;
        dirty = true;
      }
    }

    if (dirty) {
      this.save();
    }

    return {
      addedCount,
      linkedCount,
      totalLauncher: projects.length,
      items: this.data.portfolioItems
    };
  }

  recordUse(id, action, mode) {
    const previous = this.data.usage?.[id] || {};
    const usage = { ...previous, count: (previous.count || 0) + 1 };
    if (action === 'start') {
      usage.startedAt = Date.now();
      usage.mode = mode;
    } else usage.openedAt = Date.now();
    this.data.usage = { ...this.data.usage, [id]: usage };
    this.save();
    return usage;
  }

  clearUsage() {
    this.data.usage = {};
    this.save();
  }

  exportConfig() {
    const exportData = {
      ...this.data,
      projects: (this.data.projects || []).map((p) =>
        p && typeof p.customIcon === 'string' && p.customIcon.startsWith(`${ICON_SCHEME}://`)
          ? { ...p, customIcon: this.inlineIcon(p.customIcon) }
          : p
      ),
      portfolioItems: (this.data.portfolioItems || []).map((p) => {
        if (!p || typeof p !== 'object') return p;
        const out =
          typeof p.customIcon === 'string' && p.customIcon.startsWith(`${ICON_SCHEME}://`)
            ? { ...p, customIcon: this.inlineIcon(p.customIcon) }
            : { ...p };
        const cachedReadme = this.getPortfolioReadme(p.id);
        if (cachedReadme?.content) {
          out.readme = cachedReadme.content;
        }
        return out;
      })
    };
    delete exportData.usage;
    return JSON.stringify(exportData, null, 2);
  }

  importConfig(jsonString, enrich = (item) => item) {
    try {
      const parsed = JSON.parse(jsonString);
      if (!parsed || !Array.isArray(parsed.projects)) {
        throw new Error('导入的配置文件格式不正确，缺少 projects 列表');
      }
      parsed.projects.forEach(validatePorts);
      if (Array.isArray(parsed.portfolioItems)) parsed.portfolioItems.forEach(validatePorts);
      const replacedIcons = [];
      for (const rawProj of parsed.projects) {
        if (rawProj && (rawProj.composePath || rawProj.projectDir)) {
          const idx = this.data.projects.findIndex((item) => isSameProject(item, rawProj));
          const p = normalizePortUpdates(originUpdates(enrich({ ...rawProj }), this.data.projects[idx]), this.data.projects[idx]);
          if (idx >= 0) p.id = this.data.projects[idx].id;
          if (typeof p.customIcon === 'string') {
            p.customIcon = this.externalizeIcon(p.id, p.customIcon);
          }
          if (idx >= 0) {
            const prevIcon = this.data.projects[idx].customIcon;
            if (prevIcon && prevIcon !== p.customIcon) {
              replacedIcons.push(prevIcon);
            }
            this.data.projects[idx] = { ...this.data.projects[idx], ...p };
          } else {
            this.data.projects.push(p);
          }
        }
      }
      if (Array.isArray(parsed.portfolioItems)) {
        for (const rawItem of parsed.portfolioItems) {
          if (
            rawItem &&
            (rawItem.name || rawItem.appPath || rawItem.projectDir || rawItem.githubUrl || rawItem.linkedProjectId)
          ) {
            const res = this._mergePortfolioItemInternal(enrich({ ...rawItem }));
            if (res.prevIcon && res.prevIcon !== res.item?.customIcon) {
              replacedIcons.push(res.prevIcon);
            }
          }
        }
      }
      for (const project of this.data.projects) this._mirrorProject(project);
      if (parsed.settings) {
        this.data.settings = { ...this.data.settings, ...parsed.settings };
      }
      this.save();
      for (const iconUri of replacedIcons) {
        this.cleanupOrphanIcon(iconUri);
      }
      return {
        success: true,
        count: this.data.projects.length,
        portfolioCount: this.getPortfolioItems().length
      };
    } catch (err) {
      throw new Error(`配置文件导入解析失败: ${err.message}`);
    }
  }
}

export const store = new ConfigStore();
export { ConfigStore };
