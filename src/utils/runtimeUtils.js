/**
 * Renderer-safe runtime helpers for container state detection and credential masking.
 */

/**
 * Checks whether a container status/state record represents an active running container.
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
 * Masks password credentials inside connection URIs for safe display in toasts and UI tooltips.
 * @param {string} uri
 * @returns {string}
 */
export function maskUriPassword(uri) {
  if (!uri || typeof uri !== 'string') return '';
  return uri.replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/@:]*):([^/@]+)@/, '$1:••••••@');
}
