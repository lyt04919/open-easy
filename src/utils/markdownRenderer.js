/**
 * Lightweight, XSS-safe Markdown-to-HTML renderer for GitHub README display.
 * Safe GitHub README HTML tags (centered blocks, badges/images, links, kbd, details)
 * are sanitized via a strict allowlist; all other HTML is escaped.
 */

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getRawGitHubBase(githubUrl = '', defaultBranch = 'main') {
  if (!githubUrl || typeof githubUrl !== 'string') return '';
  const m = githubUrl.trim().match(/^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i);
  if (!m) return '';
  const owner = m[1];
  const repo = m[2];
  const branch = (defaultBranch || 'main').trim() || 'main';
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/`;
}

function getGitHubBlobBase(githubUrl = '', defaultBranch = 'main') {
  if (!githubUrl || typeof githubUrl !== 'string') return '';
  const m = githubUrl.trim().match(/^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i);
  if (!m) return '';
  const owner = m[1];
  const repo = m[2];
  const branch = (defaultBranch || 'main').trim() || 'main';
  return `https://github.com/${owner}/${repo}/blob/${branch}/`;
}

function sanitizeHref(rawUrl, ctx) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('#')) return trimmed;

  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return trimmed;
  }

  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const base = getGitHubBlobBase(ctx.githubUrl, ctx.defaultBranch);
    if (base) {
      const cleaned = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
      return `${base}${cleaned}`;
    }
  }
  return '';
}

function sanitizeImageSrc(rawUrl, ctx) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const base = getRawGitHubBase(ctx.githubUrl, ctx.defaultBranch);
    if (base) {
      const cleaned = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
      return `${base}${cleaned}`;
    }
  }
  return '';
}

function extractAttr(attrsStr, attrName) {
  if (!attrsStr) return '';
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrsStr.match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : '';
}

function headingClass(level) {
  const clsMap = {
    1: 'text-base font-bold text-zinc-900 dark:text-zinc-50 mt-3 mb-2 pb-1.5 border-b border-zinc-200/70 dark:border-zinc-700/70',
    2: 'text-[14px] font-bold text-zinc-900 dark:text-zinc-100 mt-3 mb-1.5 pb-1 border-b border-zinc-200/50 dark:border-zinc-800',
    3: 'text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 mt-2.5 mb-1',
    4: 'text-xs font-semibold text-zinc-800 dark:text-zinc-200 mt-2 mb-1',
    5: 'text-xs font-medium text-zinc-700 dark:text-zinc-300 mt-1.5 mb-0.5',
    6: 'text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mt-1.5 mb-0.5'
  };
  return clsMap[level] || clsMap[4];
}

function renderInline(rawText, ctx) {
  const codeTokens = [];
  const htmlTokens = [];

  // 1. Protect inline markdown code spans first so HTML inside backticks stays literal
  let text = String(rawText).replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(
      `<code class="px-1.5 py-0.5 rounded-md bg-zinc-200/75 dark:bg-zinc-800 text-[11px] font-mono text-zinc-800 dark:text-zinc-200">${escapeHtml(code)}</code>`
    );
    return `\u0000CODE${idx}\u0000`;
  });

  // 2. Strip HTML comments
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  // 3. Tokenize allowlisted safe HTML tags
  const pushHtmlToken = (html) => {
    const idx = htmlTokens.length;
    htmlTokens.push(html);
    return `\u0001HTML${idx}\u0001`;
  };

  text = text.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, slash, rawTag, attrs) => {
    const tag = rawTag.toLowerCase();
    const isClosing = slash === '/';

    if (tag === 'br' && !isClosing) {
      return pushHtmlToken('<br />');
    }
    if (tag === 'hr' && !isClosing) {
      return pushHtmlToken('<hr class="my-3 border-zinc-200/80 dark:border-zinc-700/70" />');
    }
    if (tag === 'img' && !isClosing) {
      const src = sanitizeImageSrc(extractAttr(attrs, 'src'), ctx);
      const alt = extractAttr(attrs, 'alt');
      if (!src) return alt ? `[${alt}]` : '';
      const widthAttr = extractAttr(attrs, 'width');
      const styleWidth = /^\d+(?:px|%)?$/.test(widthAttr)
        ? ` style="max-width: ${/^\d+$/.test(widthAttr) ? `${widthAttr}px` : widthAttr}"`
        : '';
      return pushHtmlToken(
        `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy"${styleWidth} class="inline-block align-middle max-w-full rounded my-0.5 mr-1" />`
      );
    }
    if (tag === 'a') {
      if (isClosing) return pushHtmlToken('</a>');
      const href = sanitizeHref(extractAttr(attrs, 'href'), ctx);
      if (!href) return '';
      if (href.startsWith('#')) {
        return pushHtmlToken('<span class="text-emerald-600 dark:text-emerald-400 underline underline-offset-2">');
      }
      return pushHtmlToken(
        `<a href="${escapeHtml(href)}" data-external-href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="text-emerald-600 dark:text-emerald-400 hover:underline underline-offset-2 break-all">`
      );
    }
    if (tag === 'p' || tag === 'div') {
      if (isClosing) return pushHtmlToken('</div>');
      const align = extractAttr(attrs, 'align').toLowerCase();
      const alignCls = align === 'center' ? ' text-center' : align === 'right' ? ' text-right' : '';
      return pushHtmlToken(`<div class="my-1.5${alignCls}">`);
    }
    if (tag === 'strong' || tag === 'b') {
      return pushHtmlToken(isClosing ? '</strong>' : '<strong class="font-semibold text-zinc-900 dark:text-zinc-100">');
    }
    if (tag === 'em' || tag === 'i') {
      return pushHtmlToken(isClosing ? '</em>' : '<em class="italic">');
    }
    if (tag === 'del' || tag === 's') {
      return pushHtmlToken(isClosing ? '</del>' : '<del class="opacity-70">');
    }
    if (tag === 'code') {
      return pushHtmlToken(
        isClosing
          ? '</code>'
          : '<code class="px-1.5 py-0.5 rounded-md bg-zinc-200/75 dark:bg-zinc-800 text-[11px] font-mono text-zinc-800 dark:text-zinc-200">'
      );
    }
    if (tag === 'kbd') {
      return pushHtmlToken(
        isClosing
          ? '</kbd>'
          : '<kbd class="px-1.5 py-0.5 rounded border border-zinc-300 dark:border-zinc-600 bg-zinc-100 dark:bg-zinc-800 text-[10.5px] font-mono shadow-xs">'
      );
    }
    if (tag === 'sub' || tag === 'sup') {
      return pushHtmlToken(isClosing ? `</${tag}>` : `<${tag}>`);
    }
    if (tag === 'details') {
      return pushHtmlToken(
        isClosing
          ? '</details>'
          : '<details class="my-2 p-2.5 rounded-xl bg-zinc-100/70 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60">'
      );
    }
    if (tag === 'summary') {
      return pushHtmlToken(isClosing ? '</summary>' : '<summary class="cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">');
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      return pushHtmlToken(isClosing ? `</${tag}>` : `<${tag} class="${headingClass(level)}">`);
    }

    // Disallowed tag -> keep raw so escapeHtml escapes it
    return full;
  });

  // 4. Escape all remaining text (including disallowed tags like <script>)
  text = escapeHtml(text);

  // 5. Markdown images: ![alt](url)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, rawUrl) => {
    const src = sanitizeImageSrc(rawUrl, ctx);
    if (!src) return alt ? `[${alt}]` : '';
    return `<img src="${escapeHtml(src)}" alt="${alt}" loading="lazy" class="max-w-full rounded-xl my-2 border border-zinc-200/70 dark:border-zinc-700/70 inline-block" />`;
  });

  // 6. Markdown links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label, rawUrl) => {
    const href = sanitizeHref(rawUrl, ctx);
    if (!href) return label;
    if (href.startsWith('#')) {
      return `<span class="text-emerald-600 dark:text-emerald-400 underline underline-offset-2">${label}</span>`;
    }
    return `<a href="${escapeHtml(href)}" data-external-href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="text-emerald-600 dark:text-emerald-400 hover:underline underline-offset-2 break-all">${label}</a>`;
  });

  // 7. Bold & italic & strikethrough
  text = text
    .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-zinc-900 dark:text-zinc-100">$1</strong>')
    .replace(/__([^_]+)__/g, '<strong class="font-semibold text-zinc-900 dark:text-zinc-100">$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del class="opacity-70">$1</del>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em class="italic">$2</em>');

  // 8. Restore tokens
  text = text.replace(/\u0001HTML(\d+)\u0001/g, (_, idx) => htmlTokens[Number(idx)] || '');
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
  return text;
}

function isTableSeparator(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length > 0 && cells.every((c) => /^\s*:?-{3,}:?\s*$/.test(c));
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Renders GitHub-flavored Markdown into sanitized HTML.
 * @param {string} markdown
 * @param {{ githubUrl?: string, defaultBranch?: string }} [options]
 * @returns {string}
 */
export function renderMarkdownToHtml(markdown, { githubUrl = '', defaultBranch = 'main' } = {}) {
  if (!markdown || typeof markdown !== 'string') return '';
  const ctx = { githubUrl, defaultBranch };
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Fenced code block
    if (/^```/.test(trimmed)) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const escapedCode = escapeHtml(codeLines.join('\n'));
      const langBadge = lang
        ? `<div class="text-[10px] font-mono uppercase tracking-wider text-zinc-400 dark:text-zinc-500 mb-1.5">${escapeHtml(lang)}</div>`
        : '';
      out.push(
        `<pre class="my-2.5 p-3 rounded-xl bg-zinc-900 dark:bg-black/60 text-zinc-100 text-[11.5px] leading-relaxed font-mono overflow-x-auto border border-zinc-800">${langBadge}<code>${escapedCode}</code></pre>`
      );
      continue;
    }

    // Blank line
    if (!trimmed) {
      i++;
      continue;
    }

    // Pure HTML comment line(s)
    if (/^<!--[\s\S]*?-->$/.test(trimmed)) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="my-3 border-zinc-200/80 dark:border-zinc-700/70" />');
      i++;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2].replace(/\s+#+\s*$/, ''), ctx);
      out.push(`<h${level} class="${headingClass(level)}">${content}</h${level}>`);
      i++;
      continue;
    }

    // Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thHtml = headers
        .map((h) => `<th class="px-2.5 py-1.5 text-left font-semibold text-zinc-700 dark:text-zinc-200 border-b border-zinc-200 dark:border-zinc-700">${renderInline(h, ctx)}</th>`)
        .join('');
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr class="border-b border-zinc-200/60 dark:border-zinc-800/70 last:border-0">${headers
              .map((_, idx) => `<td class="px-2.5 py-1.5 text-zinc-600 dark:text-zinc-300">${renderInline(row[idx] || '', ctx)}</td>`)
              .join('')}</tr>`
        )
        .join('');
      out.push(
        `<div class="my-2.5 overflow-x-auto rounded-xl border border-zinc-200/80 dark:border-zinc-700/70"><table class="w-full text-[11.5px] border-collapse"><thead class="bg-zinc-100/80 dark:bg-zinc-800/70"><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const inner = renderInline(quoteLines.join(' '), ctx);
      out.push(
        `<blockquote class="my-2 pl-3 border-l-2 border-emerald-500/60 text-zinc-600 dark:text-zinc-300 text-xs leading-relaxed">${inner}</blockquote>`
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
        const taskMatch = itemText.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          items.push(
            `<li class="flex items-start gap-1.5"><span class="mt-0.5 inline-flex items-center justify-center w-3.5 h-3.5 rounded border ${checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-zinc-300 dark:border-zinc-600'} text-[9px] shrink-0">${checked ? '✓' : ''}</span><span>${renderInline(taskMatch[2], ctx)}</span></li>`
          );
        } else {
          items.push(`<li>${renderInline(itemText, ctx)}</li>`);
        }
        i++;
      }
      out.push(`<ul class="my-2 pl-4 space-y-1 list-disc text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${renderInline(itemText, ctx)}</li>`);
        i++;
      }
      out.push(`<ol class="my-2 pl-4 space-y-1 list-decimal text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      const joined = paraLines.join(' ');
      const rendered = renderInline(joined, ctx);
      if (rendered.trim()) {
        if (/^<(?:div|h[1-6]|hr|details)\b/i.test(rendered.trim())) {
          out.push(rendered);
        } else {
          out.push(`<p class="my-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">${rendered}</p>`);
        }
      }
    }
  }

  return out.join('\n');
}
