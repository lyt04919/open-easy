/**
 * Lossless .env document parser & serializer.
 * Preserves comments, blank lines, ordering, and quote styles when editing via form view.
 */

function isSecretKey(k) {
  return /password|secret|token|key|private|auth/i.test(String(k || ''));
}

function unquoteEnvValue(rawVal) {
  const trimmed = rawVal.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = trimmed.slice(1, -1);
      if (first === '"') {
        return {
          value: inner.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'),
          quote: '"'
        };
      }
      return { value: inner, quote: "'" };
    }
  }
  return { value: trimmed, quote: '' };
}

/**
 * Formats an env value for serialization, quoting whenever spaces, hashes, quotes,
 * newlines, or leading/trailing spaces are present.
 * @param {string} value
 * @param {string} [preferredQuote='']
 * @returns {string}
 */
export function formatEnvValue(value, preferredQuote = '') {
  const str = String(value ?? '');
  const needsQuote =
    str !== str.trim() ||
    /[\s#="'\r\n]/.test(str);

  if (!needsQuote && !preferredQuote) {
    return str;
  }

  if (preferredQuote === "'" && !str.includes("'") && !str.includes('\n')) {
    return `'${str}'`;
  }

  if (needsQuote || preferredQuote === '"') {
    const escaped = str
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, '\\n');
    return `"${escaped}"`;
  }

  return str;
}

/**
 * Parses a raw .env string into lossless line tokens and editable KV form rows.
 * @param {string} text
 * @returns {{ lines: Array<object>, rows: Array<object> }}
 */
export function parseEnvDocument(text) {
  const rawLines = String(text ?? '').split(/\r?\n/);
  const lines = [];
  const rows = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      lines.push({ type: 'blank', raw });
      continue;
    }

    if (trimmed.startsWith('#')) {
      lines.push({ type: 'comment', raw });
      continue;
    }

    let body = trimmed;
    let exportPrefix = '';
    if (body.startsWith('export ')) {
      exportPrefix = 'export ';
      body = body.slice(7).trimStart();
    }

    const eqIdx = body.indexOf('=');
    if (eqIdx > 0) {
      const key = body.slice(0, eqIdx).trim();
      const rawVal = body.slice(eqIdx + 1);
      const { value, quote } = unquoteEnvValue(rawVal);
      const rowId = `row_${i}_${key}`;

      lines.push({
        type: 'kv',
        rowId,
        key,
        value,
        quote,
        exportPrefix,
        raw
      });

      rows.push({
        _rowId: rowId,
        key,
        value,
        quote,
        isSecret: isSecretKey(key),
        showSecret: false
      });
    } else {
      lines.push({ type: 'other', raw });
    }
  }

  return { lines, rows };
}

/**
 * Re-serializes form rows back into .env text while preserving original comments,
 * blank lines, ordering, and unedited KV lines.
 * @param {Array<object>} rows
 * @param {Array<object>} [originalLines=[]]
 * @returns {string}
 */
export function serializeEnvDocument(rows = [], originalLines = []) {
  const remainingById = new Map();
  const extraRows = [];

  for (const r of rows) {
    const cleanKey = String(r?.key || '').trim();
    if (!cleanKey) continue;
    if (r._rowId) {
      remainingById.set(r._rowId, { ...r, key: cleanKey });
    } else {
      extraRows.push({ ...r, key: cleanKey });
    }
  }

  const outLines = [];
  const consumedIds = new Set();

  for (const line of originalLines) {
    if (line.type !== 'kv') {
      outLines.push(line.raw);
      continue;
    }

    const updated = remainingById.get(line.rowId);
    if (!updated) {
      // Row deleted in form
      continue;
    }

    consumedIds.add(line.rowId);
    const valStr = String(updated.value ?? '');
    if (updated.key === line.key && valStr === line.value) {
      outLines.push(line.raw);
    } else {
      outLines.push(`${line.exportPrefix || ''}${updated.key}=${formatEnvValue(valStr, updated.quote || line.quote)}`);
    }
  }

  // Append any rows with _rowId not found in originalLines (safety) plus newly added rows
  for (const r of rows) {
    const cleanKey = String(r?.key || '').trim();
    if (!cleanKey) continue;
    if (r._rowId && !consumedIds.has(r._rowId)) {
      outLines.push(`${cleanKey}=${formatEnvValue(r.value ?? '', r.quote || '')}`);
    }
  }
  for (const r of extraRows) {
    outLines.push(`${r.key}=${formatEnvValue(r.value ?? '', r.quote || '')}`);
  }

  // Preserve trailing newline if original document had one
  const joined = outLines.join('\n');
  if (
    originalLines.length > 1 &&
    originalLines[originalLines.length - 1].type === 'blank' &&
    !joined.endsWith('\n')
  ) {
    return `${joined}\n`;
  }
  return joined;
}
