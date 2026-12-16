import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_WEB_PROTOCOLS = new Set(['http:', 'https:']);
const ALLOWED_DB_PROTOCOLS = new Set([
  'postgres:',
  'postgresql:',
  'mysql:',
  'mariadb:',
  'redis:',
  'rediss:',
  'mongodb:',
  'mongodb+srv:',
  'http:',
  'https:'
]);

/**
 * Checks whether a container status/state record represents an active running container.
 * Handles both Docker `State: "running"` and `Status: "Up 2 hours"`.
 * @param {object|null|undefined} container
 * @returns {boolean}
 */
export function isContainerRunning(container) {
  if (!container || typeof container !== 'object') return false;
  const state = String(container.state ?? container.State ?? '').toLowerCase().trim();
  const status = String(container.status ?? container.Status ?? '').toLowerCase().trim();
  return (
    state === 'running' ||
    state.includes('running') ||
    state.startsWith('up') ||
    status.startsWith('up') ||
    status.includes('running')
  );
}

/**
 * Validates external URL schemes before forwarding to shell.openExternal.
 * @param {string} rawUrl
 * @param {'web'|'db'} [kind='web']
 * @returns {boolean}
 */
export function isAllowedExternalUrl(rawUrl, kind = 'web') {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const allowed = kind === 'db' ? ALLOWED_DB_PROTOCOLS : ALLOWED_WEB_PROTOCOLS;
    return allowed.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Resolves a filesystem path to a directory path: returns itself if it is an existing directory,
 * otherwise returns its parent directory.
 * @param {string} targetPath
 * @returns {string}
 */
export function resolveDirectoryPath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return '';
  const trimmed = targetPath.trim();
  if (!trimmed) return '';
  try {
    if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
      return trimmed;
    }
  } catch {
    // Fall back to parent directory if stat fails
  }
  return path.dirname(trimmed);
}

/**
 * Masks password credentials inside connection URIs for safe display in notifications and tooltips.
 * @param {string} uri
 * @returns {string}
 */
export function maskUriPassword(uri) {
  if (!uri || typeof uri !== 'string') return '';
  return uri.replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/@:]*):([^/@]+)@/, '$1:••••••@');
}

export function shellQuoteArg(val) {
  return `'${String(val || '').replace(/'/g, "'\\''")}'`;
}
