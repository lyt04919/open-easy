import fs from 'node:fs';
import path from 'node:path';

/**
 * Parses a GitHub repository URL, SSH clone URL, or `owner/repo` shorthand.
 * @param {string} rawInput
 * @returns {{ owner: string, repo: string, fullName: string, canonicalUrl: string } | null}
 */
export function parseGitHubUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // git@github.com:owner/repo.git
  const sshMatch = trimmed.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    const owner = sshMatch[1];
    const repo = sshMatch[2];
    if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
    return {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      canonicalUrl: `https://github.com/${owner}/${repo}`
    };
  }

  // owner/repo shorthand (avoid Windows paths or protocols)
  if (!trimmed.includes(':') && !trimmed.includes(' ') && !trimmed.startsWith('/')) {
    const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
    if (shortMatch) {
      const owner = shortMatch[1];
      const repo = shortMatch[2];
      if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
      return {
        owner,
        repo,
        fullName: `${owner}/${repo}`,
        canonicalUrl: `https://github.com/${owner}/${repo}`
      };
    }
  }

  // https://github.com/owner/repo/... or github.com/owner/repo
  let candidate = trimmed;
  if (/^(?:www\.)?github\.com\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (/^git\+https?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^git\+/i, '');
  }

  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (
      !owner ||
      !repo ||
      !/^[A-Za-z0-9_.-]+$/.test(owner) ||
      !/^[A-Za-z0-9_.-]+$/.test(repo) ||
      owner === '.' ||
      owner === '..' ||
      repo === '.' ||
      repo === '..'
    ) {
      return null;
    }
    return {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      canonicalUrl: `https://github.com/${owner}/${repo}`
    };
  } catch {
    return null;
  }
}

/**
 * Extracts GitHub remote origin URL directly from `.git/config` without spawning git.
 * @param {string} projectDir
 * @returns {string}
 */
export function parseGitRemoteOrigin(projectDir) {
  if (!projectDir || typeof projectDir !== 'string') return '';
  try {
    const dotGitPath = path.join(projectDir, '.git');
    if (!fs.existsSync(dotGitPath)) return '';

    let configPath = '';
    const st = fs.statSync(dotGitPath);
    if (st.isDirectory()) {
      configPath = path.join(dotGitPath, 'config');
    } else if (st.isFile()) {
      const content = fs.readFileSync(dotGitPath, 'utf8');
      const m = content.match(/^gitdir:\s*(.+)$/m);
      if (m && m[1]) {
        const resolvedGitDir = path.isAbsolute(m[1].trim())
          ? m[1].trim()
          : path.resolve(projectDir, m[1].trim());
        configPath = path.join(resolvedGitDir, 'config');
      }
    }

    if (!configPath || !fs.existsSync(configPath)) return '';
    const cfg = fs.readFileSync(configPath, 'utf8');

    const lines = cfg.split(/\r?\n/);
    let inOrigin = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('[')) {
        inOrigin = /^\[remote\s+"origin"\]$/i.test(line);
        continue;
      }
      if (inOrigin) {
        const urlMatch = line.match(/^url\s*=\s*(.+)$/i);
        if (urlMatch && urlMatch[1]) {
          const parsed = parseGitHubUrl(urlMatch[1].trim());
          return parsed ? parsed.canonicalUrl : '';
        }
      }
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Maps a GitHub primary repository language to Open-Easy's tech preset label.
 * @param {string} language
 * @returns {string}
 */
export function mapLanguageToTech(language) {
  if (!language || typeof language !== 'string') return 'GitHub';
  const norm = language.trim().toLowerCase();
  if (norm === 'vue') return 'Vue';
  if (norm === 'python') return 'Python';
  if (norm === 'java') return 'Java';
  if (norm === 'go') return 'Go';
  if (norm === 'rust') return 'Rust';
  if (norm === 'javascript' || norm === 'typescript') return 'Node';
  if (norm === 'swift') return 'macOS App';
  return language.trim() || 'GitHub';
}

/**
 * Fetches public GitHub repository metadata without requiring authentication,
 * gracefully falling back for private repos or offline environments.
 * @param {string} rawInput
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 */
export async function fetchGitHubRepoMeta(rawInput, { timeoutMs = 6000, fetchImpl = globalThis.fetch } = {}) {
  const parsed = parseGitHubUrl(rawInput);
  if (!parsed) {
    return {
      ok: false,
      error: '请输入有效的 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）'
    };
  }

  const fallbackResult = () => ({
    ok: true,
    fallback: true,
    warning: '未能自动获取公开仓库信息（可能是私有仓库或网络受限），已按链接解析，可手动补充简介与技术栈',
    data: {
      name: parsed.repo,
      description: '',
      githubUrl: parsed.canonicalUrl,
      homepageUrl: '',
      tech: 'GitHub',
      repoMeta: {
        fullName: parsed.fullName,
        language: '',
        stars: 0,
        forks: 0,
        defaultBranch: '',
        updatedAt: '',
        fetchedAt: Date.now()
      }
    }
  });

  if (typeof fetchImpl !== 'function') {
    return fallbackResult();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Open-Easy'
      },
      signal: controller.signal
    });

    if (!res || !res.ok) {
      return fallbackResult();
    }

    const json = await res.json();
    if (!json || typeof json !== 'object') {
      return fallbackResult();
    }

    return {
      ok: true,
      fallback: false,
      data: {
        name: json.name || parsed.repo,
        description: json.description || '',
        githubUrl: json.html_url || parsed.canonicalUrl,
        homepageUrl: typeof json.homepage === 'string' ? json.homepage.trim() : '',
        tech: mapLanguageToTech(json.language),
        repoMeta: {
          fullName: json.full_name || parsed.fullName,
          language: json.language || '',
          stars: Number(json.stargazers_count || 0),
          forks: Number(json.forks_count || 0),
          defaultBranch: json.default_branch || 'main',
          updatedAt: json.updated_at || '',
          fetchedAt: Date.now()
        }
      }
    };
  } catch {
    return fallbackResult();
  } finally {
    clearTimeout(timer);
  }
}

const MAX_README_CHARS = 100000;

function truncateReadme(text) {
  if (typeof text !== 'string') return '';
  if (text.length <= MAX_README_CHARS) return text;
  return `${text.slice(0, MAX_README_CHARS)}\n\n... (README 内容较长，已截断显示前 100,000 字符)`;
}

function readLocalReadmeFallback(projectDir) {
  if (!projectDir || typeof projectDir !== 'string') return '';
  const candidates = ['README.md', 'readme.md', 'README.MD', 'Readme.md', 'README.txt', 'README'];
  for (const name of candidates) {
    try {
      const fullPath = path.join(projectDir, name);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return truncateReadme(fs.readFileSync(fullPath, 'utf8'));
      }
    } catch {
      // ignore individual read errors
    }
  }
  return '';
}

/**
 * Fetches the README markdown content of a public GitHub repository,
 * with optional local projectDir README.md fallback for offline/private repos.
 * @param {string} rawInput
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch, projectDir?: string }} [options]
 */
export async function fetchGitHubReadme(
  rawInput,
  { timeoutMs = 7000, fetchImpl = globalThis.fetch, projectDir = '', defaultBranch = '', preferLocal = false } = {}
) {
  if (preferLocal && projectDir) {
    const localContent = readLocalReadmeFallback(projectDir);
    if (localContent) {
      return { ok: true, content: localContent, source: 'local', fetchedAt: Date.now() };
    }
  }

  const parsed = parseGitHubUrl(rawInput);
  if (!parsed) {
    const localContent = readLocalReadmeFallback(projectDir);
    if (localContent) {
      return { ok: true, content: localContent, source: 'local', fetchedAt: Date.now() };
    }
    return { ok: false, error: '无效的 GitHub 仓库地址' };
  }

  if (typeof fetchImpl !== 'function') {
    const localContent = readLocalReadmeFallback(projectDir);
    if (localContent) {
      return { ok: true, content: localContent, source: 'local', fetchedAt: Date.now() };
    }
    return { ok: false, error: '当前环境不支持网络请求' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const readResponseText = async (res) => {
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const json = await res.json();
      if (json && typeof json.content === 'string') {
        return Buffer.from(json.content, json.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
      }
      return '';
    }
    return await res.text();
  };

  try {
    // Fast path: raw.githubusercontent.com CDN for standard README.md
    const branch = (defaultBranch || 'main').trim() || 'main';
    try {
      const rawUrl = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(branch)}/README.md`;
      const rawRes = await fetchImpl(rawUrl, {
        headers: { 'User-Agent': 'Open-Easy' },
        signal: controller.signal
      });
      if (rawRes && rawRes.ok) {
        const rawText = await readResponseText(rawRes);
        if (rawText && rawText.trim()) {
          return {
            ok: true,
            content: truncateReadme(rawText),
            source: 'github',
            fetchedAt: Date.now()
          };
        }
      }
    } catch {
      // Fall through to GitHub REST API if CDN fails or aborts
    }

    const res = await fetchImpl(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/readme`, {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'Open-Easy'
      },
      signal: controller.signal
    });

    if (res && res.ok) {
      const rawText = await readResponseText(res);
      if (rawText && rawText.trim()) {
        return {
          ok: true,
          content: truncateReadme(rawText),
          source: 'github',
          fetchedAt: Date.now()
        };
      }
      return { ok: false, notFound: true, error: '该仓库暂无 README 内容' };
    }

    const localContent = readLocalReadmeFallback(projectDir);
    if (localContent) {
      return { ok: true, content: localContent, source: 'local', fetchedAt: Date.now() };
    }

    if (res?.status === 404) {
      return { ok: false, notFound: true, error: '该仓库未找到 README 文件（或为私有仓库）' };
    }
    return { ok: false, error: `拉取 README 失败（HTTP ${res?.status || '未知'}）` };
  } catch {
    const localContent = readLocalReadmeFallback(projectDir);
    if (localContent) {
      return { ok: true, content: localContent, source: 'local', fetchedAt: Date.now() };
    }
    return { ok: false, error: '无法连接 GitHub 获取 README（请检查网络或代理设置）' };
  } finally {
    clearTimeout(timer);
  }
}
