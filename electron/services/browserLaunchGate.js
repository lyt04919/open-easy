// Each verification is bound to one attempt and one endpoint. Verify the
// concrete address (not one family's HTTP probe and the other's listener).
export function createBrowserLaunchGate({ probe, ownsListener, publishes, open, canOpen = () => true, now = Date.now }) {
  const attempts = new Map();
  function cancel(id) { attempts.delete(id); }
  function begin(id, { deadline = now() + 60000, ...options } = {}) {
    const launchToken = Symbol('browser launch');
    attempts.set(id, { launchToken, deadline, ...options });
    return launchToken;
  }
  function isCurrent(id, token) {
    const attempt = attempts.get(id);
    return Boolean(attempt && attempt.launchToken === token && now() < attempt.deadline && canOpen() &&
      (!attempt.isCurrent || attempt.isCurrent()));
  }
  async function openWhenReady(id, launchToken, url, ready, expectedPort) {
    const attempt = attempts.get(id);
    const current = () => isCurrent(id, launchToken);
    if (ready !== true || !current() || attempt.probing || attempt.opened) return false;
    let endpoint;
    try { endpoint = new URL(url); } catch { return false; }
    const port = Number(endpoint.port) || (endpoint.protocol === 'https:' ? 443 : 80);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
        !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) || !expectedPort || port !== expectedPort) return false;
    if (attempt.entryTarget && attempt.entryTarget !== endpoint.href) return false;
    attempt.entryTarget = endpoint.href;
    attempt.probing = true;
    try {
      const hosts = endpoint.hostname === 'localhost' ? ['127.0.0.1', '[::1]'] : [endpoint.hostname];
      for (const host of hosts) {
        if (!current()) return false;
        const address = new URL(endpoint);
        address.hostname = host;
        const target = { url: address.href, host, port };
        const owned = attempt.compose ? await publishes(attempt.compose, target) : await ownsListener(id, target);
        if (!owned || !current() || !await probe(target.url) || !current()) continue;
        // Recheck ownership after the HTTP round trip before opening the URL.
        if (!(attempt.compose ? await publishes(attempt.compose, target) : await ownsListener(id, target)) || !current()) continue;
        attempt.opened = true;
        await open(address.href);
        return true;
      }
      return false;
    } catch { return false; }
    finally { attempt.probing = false; }
  }
  return { begin, cancel, isCurrent, openWhenReady };
}
