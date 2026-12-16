import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { commandRoles, isPortEnvKey } from '../../shared/portConflictPlanner.js';
import { invalidatePortCache, portNumber, splitPortCommand } from './portDetector.js';
import { inspectComposeFile, invalidateComposeCache, resolveComposeOverride } from './composeParser.js';
import { planLocalLaunch } from './portOverride.js';

export const portRoles = ['frontend', 'backend'];
export const portField = (role, prefix = '') => prefix ? `${prefix}${role[0].toUpperCase()}${role.slice(1)}Port` : `${role}Port`;
const sha = value => createHash('sha256').update(value).digest('hex');
const inside = (root, file) => file === root || file.startsWith(root + path.sep);
const dockerMode = mode => mode === 'docker' || mode === 'docker-watch';
const locks = new Map();

export async function withProjectSyncLock(projectDir, fn) {
  let root = path.resolve(projectDir || '.');
  try { root = fs.realpathSync(root); } catch {}
  const previous = locks.get(root);
  let release;
  const turn = new Promise(resolve => { release = resolve; });
  locks.set(root, turn);
  try { await previous; return await fn(); }
  finally {
    release();
    if (locks.get(root) === turn) locks.delete(root);
  }
}

function readSource(root, candidate) {
  const file = fs.realpathSync(candidate);
  if (!inside(root, file)) throw new Error(`文件超出项目目录：${candidate}`);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error(`不安全或过大的文件：${file}`);
  if (!(stat.mode & 0o222) || !(fs.statSync(path.dirname(file)).mode & 0o222)) throw new Error(`文件或目录不可写：${file}`);
  fs.accessSync(file, fs.constants.W_OK);
  fs.accessSync(path.dirname(file), fs.constants.W_OK);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  let buf;
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new Error(`文件在读取前已变动：${file}`);
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (!n) break;
      length += n;
    }
    if (length !== stat.size || fs.realpathSync(file) !== file) throw new Error(`文件在读取期间已变动：${file}`);
    buf = bytes.subarray(0, length);
  } finally { fs.closeSync(fd); }
  const text = buf.toString('utf8');
  if (buf.includes(0) || !Buffer.from(text).equals(buf)) throw new Error(`非 UTF-8 文本：${file}`);
  return { file, stat, buf, text, hash: sha(buf) };
}

function optional(root, file) {
  try { return readSource(root, file); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

function target(root, source, kind, index, rawToken, extra = {}) {
  const currentPort = portNumber(rawToken);
  if (!currentPort || source.text.slice(index, index + rawToken.length) !== rawToken) return null;
  const startOffset = Buffer.byteLength(source.text.slice(0, index));
  return { kind, file: source.file, relFile: path.relative(root, source.file), rawToken, startOffset,
    endOffset: startOffset + Buffer.byteLength(rawToken), currentPort, fileSha256: source.hash,
    dev: source.stat.dev, ino: source.stat.ino, ...extra };
}

function envAssignments(text, key) {
  return [...text.matchAll(/^[\t ]*(?:export[\t ]+)?([A-Za-z_]\w*)[\t ]*=[\t ]*([^\r\n]*)/gm)]
    .filter(m => !key || m[1] === key)
    .map(m => {
      const raw = m[2].replace(/\s+#.*$/, '').trimEnd();
      const quoted = raw.match(/^(['"])(.*)\1$/);
      return { key: m[1], value: quoted?.[2] ?? raw, quote: quoted?.[1], at: m.index + m[0].length - m[2].length + (quoted ? 1 : 0) };
    });
}

function decodeScript(raw) {
  const chars = [];
  const offsets = [];
  for (const match of raw.matchAll(/\\(?:u[\da-fA-F]{4}|.)|[\s\S]/g)) {
    const decoded = match[0][0] === '\\' ? JSON.parse(`"${match[0]}"`) : match[0];
    chars.push(decoded);
    offsets.push(match.index);
  }
  return { value: chars.join(''), offsets };
}

function yamlAt(raw, keys) {
  const doc = YAML.parseDocument(raw, { uniqueKeys: true });
  if (doc.errors.length) throw new Error('配置语法无效或存在重复定义');
  const node = doc.getIn(keys, true);
  if (!YAML.isScalar(node) || !node.range) return null;
  const text = raw.slice(node.range[0], node.range[1]);
  const quote = /^(['"])(.*)\1$/.exec(text);
  return { value: quote?.[2] ?? text, at: node.range[0] + (quote ? 1 : 0) };
}

// Tokenize before interpreting properties. Strings, templates and comments
// are single tokens, never scanned as source code. Refuse computed values.
function jsTokens(raw) {
  const re = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/[^\s/][^\r\n/]*\/[dgimsuvy]*|[\w$]+|[^\s]/g;
  return [...raw.matchAll(re)].filter(m => !/^\/[/\*]/.test(m[0])).map(m => ({ raw: m[0], at: m.index }));
}
const unquote = token => /^(['"])([^\\]*)\1$/.exec(token || '')?.[2];

function jsProperties(raw) {
  const tokens = jsTokens(raw);
  // Only consider the exported configuration object, not example objects or
  // strings elsewhere in the same file. Arbitrary factories are not evaluated.
  const words = tokens.map(t => t.raw);
  const roots = [];
  for (let i = 0; i < words.length; i++) {
    let at;
    if (words[i] === 'export' && words[i + 1] === 'default') at = i + 2;
    if (words.slice(i, i + 4).join(' ') === 'module . exports =') at = i + 4;
    if (at === undefined) continue;
    if (/^define(?:Config|NuxtConfig|AstroConfig|ViteConfig)$/.test(words[at]) && words[at + 1] === '(') at += 2;
    if (words[at] !== '{' && /^[A-Za-z_$][\w$]*$/.test(words[at])) {
      const aliases = words.flatMap((word, j) => {
        if (word !== 'const' || words[j + 1] !== words[at]) return [];
        const eq = words[j + 2] === ':' && /^[A-Za-z_$][\w$]*$/.test(words[j + 3]) ? j + 4 : j + 2;
        return words[eq] === '=' && words[eq + 1] === '{' ? [eq + 1] : [];
      });
      if (aliases.length === 1) [at] = aliases;
    }
    if (words[at] === '{') roots.push(tokens[at].at);
  }
  if (roots.length !== 1) return [];
  const stack = [];
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const { raw: token } = tokens[i];
    if (['{', '[', '('].includes(token)) {
      let name = tokens[i - 1]?.raw === ':' ? tokens[i - 2]?.raw : '';
      const arrow = words[i - 1] === '>' && words[i - 2] === '=';
      if ((token === '{' || token === '[') && words[i - (arrow ? 3 : 1)] === ')') {
        let depth = 1;
        let j = i - (arrow ? 4 : 2);
        for (; j >= 0 && depth; j--) {
          if (words[j] === ')') depth++;
          if (words[j] === '(') depth--;
        }
        if (['async', 'function'].includes(words[j])) {
          while (['async', 'function'].includes(words[j])) j--;
          name = words[j] === ':' ? words[j - 1] : '';
        } else name = arrow ? words[j] === ':' ? words[j - 1] : '' : words[j] || '';
      }
      if (token === '[' && stack.at(-1)?.token === '{' && ['{', ','].includes(tokens[i - 1]?.raw)) stack.at(-1).uncertain = true;
      stack.push({ token, name: unquote(name) ?? name, at: tokens[i].at });
    } else if (['}', ']', ')'].includes(token)) {
      if (stack.pop()?.token !== { '}': '{', ']': '[', ')': '(' }[token]) return [];
    } else if (token === '.' && tokens[i + 1]?.raw === '.' && tokens[i + 2]?.raw === '.' && stack.at(-1)?.token === '{') {
      stack.at(-1).uncertain = true;
    } else if (stack.at(-1)?.token === '{' && ['{', ','].includes(tokens[i - 1]?.raw) && tokens[i + 1]?.raw === ':') {
      const root = stack.findIndex(frame => frame.at === roots[0]);
      if (root >= 0) out.push({ key: unquote(token) ?? token, scope: stack.slice(root), value: tokens[i + 2], end: tokens[i + 3]?.raw });
    }
  }
  return stack.length ? [] : out;
}

function publishedOffset(text, node) {
  if (!node.publishedRange) return null;
  const [start, end] = node.publishedRange;
  const raw = text.slice(start, end);
  const quote = /^(['"])(.*)\1$/.exec(raw);
  const body = quote?.[2] ?? raw;
  const at = start + (quote ? 1 : 0);
  const token = node.published;
  if (node.syntax === 'long') return body === token ? at : null;
  // Container field cannot contain an unbalanced interpolation or port range.
  const tail = body.match(/:(?:\d+|\$\{[^{}]+\})(?:\/(?:tcp|udp))?$/);
  if (!tail) return null;
  const index = tail.index - token.length;
  return index >= 0 && (index === 0 || body[index - 1] === ':') && body.slice(index, tail.index) === token ? at + index : null;
}

function composeTarget(root, context, role, inspected) {
  if (!inspected?.sourceValid || (context.overrideFile && !inspected.overrideFile)) throw new Error('Compose 启动组合无效');
  const serviceName = inspected[`${role}ServiceName`];
  const services = inspected.parsedServices.filter(s => s.role === role);
  const nodes = inspected.portSources.filter(p => p.serviceName === serviceName && !p.isDynamic);
  if (services.length > 1 || new Set(nodes.map(p => p.container)).size !== nodes.length) throw new Error('角色或发布端口不唯一');
  if (nodes.length > 1) return null; // Legacy runtime substitution for a primary + supplemental publication.
  const node = nodes[0];
  if (!node) return null;
  if (node.variableState === 'blocked') throw new Error('变量被进程环境遮蔽或被其他字段复用');
  if (node.variableState === 'runtime') return null;
  if (!node.host || !node.container || node.unresolved || !services[0]?.ports.some(p => p.raw === node.raw)) return null;
  const extra = { serviceName, key: node.envVar || undefined };
  if (node.variableState === 'dotenv') {
    const env = readSource(root, path.join(path.dirname(fs.realpathSync(context.composePath)), '.env'));
    const defs = envAssignments(env.text, node.envVar);
    if (defs.length !== 1 || portNumber(defs[0].value) !== node.host) throw new Error('Compose .env 端口重复或不是数字字面量');
    return target(root, env, 'compose-env', defs[0].at, defs[0].value, extra);
  }
  const source = readSource(root, node.sourceFile);
  const at = publishedOffset(source.text, node);
  if (at == null) return null;
  if (!node.envVar) return target(root, source, 'compose-port', at, node.published, extra);
  const fallback = /^\$\{[A-Za-z_]\w*:-([0-9]+)\}$/.exec(node.published);
  return fallback && target(root, source, 'compose-port', at + node.published.length - fallback[1].length - 1, fallback[1], extra);
}

const shellCompound = /[;&|\r\n]|`|\$\(|\b(?:concurrently|npm-run-all|run-p|run-s)\b/;
function entryArg(command) {
  const tokens = [...command.matchAll(/(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s'";&|<>])+|[;&|<>]/g)];
  const args = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token[0] === '--') break;
    const m = /^(--server\.port|--port|-p)(?:=(.+))?$/.exec(token[0]);
    if (!m) continue;
    const value = m[2] ? token : tokens[++i];
    const raw = m[2] || value?.[0] || '';
    args.push({ flag: m[1], raw, value: unquote(raw) ?? raw, at: (value?.index ?? token.index) + (m[2] ? m[1].length + 1 : 0) });
  }
  return args;
}
const frameworkRole = cmd => commandRoles(cmd.replace(/^(?:exec\s+)?(?:\S+\/)?(?=java\b)/, ''));

function scriptTargets(root, source, detected, env, launchCwd) {
  const loaded = [];
  const hits = {};
  const data = [];
  const scopeOf = new Map();
  const unsafeUses = new Set();
  const externalUses = new Map();
  const scope = [];
  let cwd = launchCwd;
  let offset = 0;
  // Join escaped physical line breaks without moving any original offsets.
  const logical = source.text.replace(/\\\r?\n/g, m => ' '.repeat(m.length));
  for (const original of logical.split('\n')) {
    const at = offset;
    offset += original.length + 1;
    // Mask quoted text when looking for comments, redirects and shell operators.
    const mask = original.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, m => '_'.repeat(m.length));
    const comment = mask.search(/(?:^|\s)#/);
    const end = comment < 0 ? original.length : comment;
    let body = original.slice(0, end);
    const syntax = mask.slice(0, end);
    const trimmed = body.trim();
    if (!trimmed) continue;
    if (/^(?:eval|trap)\b|<<|^\s*\w+\s*\(\)\s*\{/.test(syntax.trim())) throw new Error('脚本含有无法静态证明的执行语法');
    if (/^(?:fi|done|esac)\b/.test(trimmed)) scope.pop();
    else if (/^(?:if|for|while|until|case)\b/.test(trimmed)) scope.push(`${at}:first`);
    else if (/^(?:else|elif)\b/.test(trimmed) && scope.length) scope[scope.length - 1] = `${at}:else`;
    scopeOf.set(at, scope.join('/'));
    const load = /^\s*(?:source|\.)\s+["']?([\w./-]*\.env(?:\.[\w.-]+)?)["']?\s*$/.exec(body);
    if (load) {
      if (!cwd || scope.length) throw new Error('脚本环境文件的目录或加载条件无法证明');
      const file = readSource(root, path.resolve(cwd, load[1]));
      if (file.text.split(/\r?\n/).some(line => line.trim() && !line.trimStart().startsWith('#') &&
        !/^\s*(?:export\s+)?[A-Za-z_]\w*=(?:'[^']*'|"[^"`$\\]*"|[^\s;&|<>`'"$\\]*)(?:\s+#.*|\s*)$/.test(line))) throw new Error('环境文件不是静态赋值');
      loaded.push({ source: file, at });
      continue;
    }
    if (/^(?:source\s|\.\s)/.test(trimmed)) throw new Error('脚本加载文件无法证明');
    if (/^cd\s/.test(trimmed)) {
      const sub = /^cd\s+["']?([\w./-]+)["']?\s*$/.exec(trimmed);
      cwd = cwd && sub && !scope.length ? path.resolve(cwd, sub[1]) : null;
      continue;
    }
    if (/^(?:echo|printf|if|elif|while|until)\b|^\[/.test(trimmed)) {
      if (entryArg(body).length || /(?:`|\$\()[^\n]*\b(?:java|vite|node|uvicorn)\b/.test(body)) throw new Error('脚本控制流中存在另一端口消费者');
      continue;
    }
    for (const m of body.matchAll(/\$(?:\{([A-Za-z_]\w*)|([A-Za-z_]\w*))/g)) {
      const key = m[1] || m[2];
      externalUses.set(key, (externalUses.get(key) || 0) + 1);
    }
    for (const m of syntax.matchAll(/\b([A-Za-z_]\w*)\+=/g)) unsafeUses.add(m[1]);
    if (/^(?:unset|read|declare|typeset|local|readonly)\b/.test(trimmed)) {
      for (const m of trimmed.slice(trimmed.indexOf(' ') + 1).matchAll(/\b[A-Za-z_]\w*\b/g)) unsafeUses.add(m[0]);
      continue;
    }
    const command = trimmed.replace(/^(?:(?:exec|nohup|command)\s+)+/, '');
    if (!/^(?:(?:[\w./-]+\/)?(?:java|node|python3?|vite|next|nuxt|nuxi|astro|uvicorn|flask|ng|vue-cli-service|gradlew?|mvnw?)|"\$\{?JAVA(?:_HOME|_CMD)?[^"\s]*"|\.\/[\w./-]+)\s/.test(command)) continue;
    const redirect = syntax.search(/\s(?:\d*[<>]|&(?:\s|$))/);
    if (redirect >= 0) body = body.slice(0, redirect);
    if (/[;|&]|`|\$\(/.test(syntax.slice(0, body.length))) throw new Error('脚本端口消费者不明确');
    const args = entryArg(body);
    if (!args.length) continue;
    const roles = frameworkRole(command);
    if (/^"\$\{?JAVA(?:_HOME|_CMD)?[^"\s]*"\s/.test(command) && !roles.includes('backend')) roles.push('backend');
    if (!roles.length && /^(?:node|python3?|java|\.\/\S+)\s/.test(command)) {
      const known = portRoles.filter(r => detected[`${r}Dir`] || detected[portField(r, 'detected')]);
      if (known.length === 1) roles.push(known[0]);
    }
    for (const arg of args) {
      const java = /^(?:[\w./-]*\/)?java\s|^"\$\{?JAVA/.test(command);
      if (java && (arg.flag !== '--server.port' || !/\s-jar\s+\S+[\s\S]*\s--server\.port(?:\s|=)/.test(command))) throw new Error('无法证明 Java 启动参数消费端口');
      const role = arg.flag === '--server.port' && roles.includes('backend') ? 'backend' : roles.length === 1 ? roles[0] : null;
      if (!role) throw new Error('脚本端口角色不明确');
      data.push({ role, arg, at });
    }
  }
  const consumedKeys = data.map(({ arg }) => /^\$(?:\{([A-Za-z_]\w*)(?::-([0-9]+))?\}|([A-Za-z_]\w*))$/.exec(arg.value)).map(m => m?.[1] || m?.[3]);
  for (const { role, arg, at } of data) {
    if (Object.hasOwn(hits, role)) throw new Error('脚本存在多个端口消费者');
    const pos = at + arg.at + (arg.raw === arg.value ? 0 : 1);
    if (portNumber(arg.value)) { hits[role] = target(root, source, 'script-arg', pos, arg.value); continue; }
    const ref = /^\$(?:\{([A-Za-z_]\w*)(?::-([0-9]+))?\}|([A-Za-z_]\w*))$/.exec(arg.value);
    const key = ref?.[1] || ref?.[3];
    if (!key || arg.raw.startsWith("'") || !isPortEnvKey(key)) throw new Error('脚本端口表达式无法证明');
    const defs = [source, ...loaded.map(l => l.source)].flatMap(file => envAssignments(file.text, key).map(def => ({ ...def, file,
      before: file === source ? def.at < pos : loaded.find(l => l.source === file).at < at })));
    const def = defs[0];
    const ownFallback = def?.value.match(/^\$\{([A-Za-z_]\w*):-([0-9]+)\}$/);
    if (defs.length > 1 || unsafeUses.has(key) || consumedKeys.filter(k => k === key).length !== 1 ||
      externalUses.get(key) !== (ownFallback?.[1] === key ? 2 : 1)) throw new Error('脚本变量被复用或重复定义');
    if (def?.file === source) {
      const line = source.text.lastIndexOf('\n', def.at - 1) + 1;
      const defScope = scopeOf.get(line);
      const consumer = scopeOf.get(at);
      if (defScope === undefined || (defScope && consumer !== defScope && !consumer?.startsWith(defScope + '/'))) throw new Error('脚本端口赋值不一定在当前启动命令前执行');
    }
    if (def && def.before && portNumber(def.value)) hits[role] = target(root, def.file, def.file === source ? 'script-var' : 'dotenv', def.at, def.value, { key });
    else if (def && def.before && ownFallback?.[1] === key && def.quote !== "'" && env[key] === undefined) {
      hits[role] = target(root, def.file, 'script-var', def.at + def.value.length - ownFallback[2].length - 1, ownFallback[2], { key });
    } else if (!def && ref[2] && env[key] === undefined) hits[role] = target(root, source, 'script-arg', pos + arg.value.length - ref[2].length - 1, ref[2], { key });
    else throw new Error('脚本变量值无法证明或被环境遮蔽');
  }
  return hits;
}

function localTargets(root, context, cwd, body, env) {
  if (!body || !inside(root, fs.realpathSync(cwd))) return {};
  if (shellCompound.test(body)) return {}; // Preserve the legacy runtime plan; no file is proven.
  const shell = /^(?:(?:bash|zsh|sh)\s+)?["']?([\w./-]*(?:start|dev|run)[\w.-]*\.sh)["']?(?:\s|$)/.exec(body);
  if (shell) {
    const file = optional(root, path.resolve(cwd, shell[1]));
    return file ? scriptTargets(root, file, context.localDetected || {}, env, cwd) : {};
  }
  let pkg, script, executable = body;
  const runner = /^(npm|pnpm|yarn|bun)\s+(?:(?:--prefix|-C)\s+["']?([\w./-]+)["']?\s+)?(?:(run)\s+)?([\w:-]+)(.*)$/.exec(body);
  if (runner && (runner[1] !== 'npm' || runner[3] || runner[4] === 'start')) {
    cwd = path.resolve(cwd, runner[2] || '.');
    pkg = readSource(root, path.join(cwd, 'package.json'));
    // npm consumes JSON strings, including escaped quotes. Translate decoded
    // argument offsets back to the raw JSON before constructing the patch.
    JSON.parse(pkg.text);
    const node = yamlAt(pkg.text, ['scripts', runner[4]]);
    if (!node) return {};
    script = { ...node, ...decodeScript(node.value) };
    if (shellCompound.test(script.value) || /\\/.test(script.value) || entryArg(runner[5].trim()).length) return {};
    executable = script.value.trim();
    const nested = /^(?:(?:bash|zsh|sh)\s+)?([\w./-]*(?:start|dev|run)[\w.-]*\.sh)(?:\s|$)/.exec(executable);
    if (nested) return scriptTargets(root, readSource(root, path.resolve(cwd, nested[1])), context.localDetected || {}, env, cwd);
  }
  const prefix = executable.match(/^(?:env\s+)?(?:[A-Za-z_]\w*=(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)\s+)+/)?.[0] || '';
  const roles = frameworkRole(executable.slice(prefix.length));
  const args = entryArg(executable);
  const assignments = [...prefix.matchAll(/(?:^|\s)PORT=(["']?)(\d+)\1(?=\s|$)/g)];
  if (args.length || assignments.length) {
    if (args.length + assignments.length !== 1 || roles.length !== 1) throw new Error('命令含歧义的端口参数');
    if (!pkg) return {}; // Literal lives in the command, not in a file.
    const arg = args[0];
    const value = arg?.value || assignments[0]?.[2] || '';
    const at = arg ? arg.at + (arg.raw === arg.value ? 0 : 1) : assignments[0].index + assignments[0][0].length - value.length - assignments[0][1].length;
    const hit = target(root, pkg, 'package-script', script.at + script.offsets[script.value.indexOf(executable) + at], value);
    if (!hit) throw new Error('package script 的端口不是数字字面量');
    return { [roles[0]]: hit };
  }
  const front = /^(vite|nuxt|nuxi|astro|webpack|vue-cli-service|ng)(?:\s|$)/.exec(executable)?.[1];
  if (front) {
    if (/\s(?:--mode|--project|--configuration|-c|--)(?=\s|=|$)/.test(executable)) throw new Error('非默认构建配置未能证明');
    if (front === 'ng') {
      if (!/^ng\s+serve\s*$/.test(executable)) return {};
      const file = optional(root, path.join(cwd, 'angular.json'));
      if (!file) return {};
      const projects = JSON.parse(file.text).projects || {};
      const names = Object.keys(projects);
      if (names.length !== 1 || projects[names[0]]?.architect?.serve?.defaultConfiguration) throw new Error('Angular serve 配置不唯一');
      const node = yamlAt(file.text, ['projects', names[0], 'architect', 'serve', 'options', 'port']);
      return { frontend: node && target(root, file, 'angular-json', node.at, node.value) };
    }
    const subcommand = executable.slice(front.length).trim().match(/^[\w./-]+/)?.[0];
    const allowedSubcommands = { vite: ['dev', 'serve', 'preview'], nuxt: ['dev'], nuxi: ['dev'], astro: ['dev', 'preview'], webpack: ['serve'], 'vue-cli-service': ['serve'] };
    if (!(front === 'vite' && (!subcommand || subcommand.startsWith('-'))) && !allowedSubcommands[front]?.includes(subcommand)) return {};
    const name = { nuxi: 'nuxt', 'vue-cli-service': 'vue' }[front] || front;
    const configs = [...executable.matchAll(/\s--config(?:=|\s+)([\w./-]+)(?=\s|$)/g)];
    if (configs.length > 1 || !configs.length && /\s--config\b/.test(executable)) throw new Error('配置文件路径无法证明');
    const explicit = configs[0];
    const files = (explicit ? [explicit[1]] : ['js','ts','mjs','cjs','mts','cts'].map(ext => `${name}.config.${ext}`))
      .map(file => optional(root, path.join(cwd, file))).filter(Boolean);
    if (files.length > 1) throw new Error('存在多个构建配置');
    const file = files[0];
    if (!file) return {};
    const sections = ['webpack', 'vue'].includes(name) ? ['devServer'] : name === 'nuxt' ? ['server', 'devServer'] :
      name === 'vite' && /^vite\s+preview\b/.test(executable) ? ['preview'] : ['server'];
    const props = jsProperties(file.text);
    const definitions = props.filter(p => p.scope.length === 1 && sections.includes(p.key));
    if (definitions.length > 1) throw new Error('构建配置的服务定义不唯一');
    const nodes = props.filter(p => p.key === 'port' && p.scope.length === 2 && sections.includes(p.scope.at(-1)?.name));
    if (nodes.length > 1) throw new Error('构建配置端口定义不唯一');
    const n = nodes[0];
    if (n && (n.scope.some(frame => frame.uncertain) || !([',', '}'].includes(n.end) && portNumber(n.value.raw)))) throw new Error('构建配置端口不是数字字面量');
    return { frontend: n && target(root, file, 'js-ts-config', n.value.at, n.value.raw) };
  }
  if (/^(?:exec\s+)?(?:\S*\/)?(?:java|mvnw?|gradlew?)\b/.test(executable)) {
    if (!/\b(?:java\s+.*-jar|spring-boot:run|bootRun)\b/.test(executable)) return {};
    if (/spring\.config|spring-boot\.run\.arguments/.test(executable) || ['SPRING_CONFIG_LOCATION', 'SPRING_CONFIG_NAME', 'SPRING_CONFIG_ADDITIONAL_LOCATION', 'SPRING_APPLICATION_JSON', 'SERVER_PORT', 'JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS'].some(key => env[key] !== undefined)) throw new Error('Spring 配置被启动参数或环境覆盖');
    const cliProfile = [...executable.matchAll(/(?:^|\s)--spring\.profiles\.active=([\w-]+)(?=\s|$)/g)];
    const activeProfile = cliProfile[0]?.[1] ?? env.SPRING_PROFILES_ACTIVE;
    if (cliProfile.length > 1 || executable.includes('spring.profiles') && cliProfile.length !== 1 || activeProfile !== undefined && !/^[\w-]+$/.test(activeProfile)) throw new Error('Spring 启用的 profile 无法证明');
    const dirs = ['', 'config'];
    if (/\b(?:spring-boot:run|bootRun)\b/.test(executable)) dirs.push('src/main/resources');
    const files = dirs.flatMap(dir => {
      try {
        const directory = path.join(cwd, dir);
        if (!inside(root, fs.realpathSync(directory))) throw new Error('Spring 配置目录超出项目边界');
        return fs.readdirSync(directory).filter(name => {
          const match = /^application(?:-([\w.-]+))?\.(?:properties|ya?ml)$/.exec(name);
          return match && (!match[1] || match[1] === activeProfile);
        }).map(name => path.join(directory, name));
      }
      catch (err) { if (err.code === 'ENOENT') return []; throw err; }
    });
    const nodes = files.flatMap(file => {
      const source = readSource(root, file);
      if (file.endsWith('.properties')) {
        if (/^[\t ]*spring\.(?:profiles\.|config\.)/m.test(source.text)) throw new Error('Spring 配置含有导入或 profile 选择');
        return [...source.text.matchAll(/^[\t ]*server\\?\.port(?:[\t ]*[:=][\t ]*|[\t ]+)([^\r\n]*)/gm)].map(m => ({ source, kind: 'properties', at: m.index + m[0].length - m[1].length, value: m[1].trimEnd() }));
      }
      if (/\b(?:profiles|on-profile|import|activate)\s*:/.test(source.text)) throw new Error('Spring 配置含有导入或 profile 选择');
      const node = yamlAt(source.text, ['server', 'port']);
      return node ? [{ source, kind: 'yaml-nested', ...node }] : [];
    });
    if (nodes.length > 1) throw new Error('Spring 生效配置不唯一');
    const n = nodes[0];
    if (n && !portNumber(n.value)) throw new Error('Spring 端口不是数字字面量');
    return { backend: n && target(root, n.source, n.kind, n.at, n.value, { key: 'server.port' }) };
  }
  const simple = /^(?:python3?\s+([\w./-]+\.py)|go\s+run\s+([\w./-]+\.go)|cargo\s+run)\s*$/.exec(executable);
  if (simple) {
    const file = optional(root, path.join(cwd, simple[1] || simple[2] || 'Rocket.toml'));
    if (!file) return {};
    const kind = simple[1] ? 'python-arg' : simple[2] ? 'go-const' : 'rust-toml';
    if (!simple[1] && !simple[2] && (env.ROCKET_PORT !== undefined || env.ROCKET_CONFIG !== undefined || env.ROCKET_PROFILE !== undefined)) throw new Error('Rocket 端口被进程环境遮蔽');
    const mask = m => m.replace(/[^\r\n]/g, ' ');
    const raw = simple[1] ? file.text.replace(/'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"/g, mask) :
      simple[2] ? file.text.replace(/\/\*[\s\S]*?(?:\*\/|$)|`[\s\S]*?(?:`|$)/g, mask) : file.text;
    const pattern = simple[1] ? /^[\t ]*(?!#)(?:\w+\.)?(?:run|run_app)\([^()\r\n#]*?\bport\s*=\s*(\d+)(?=\s*[,\)])/gm :
      simple[2] ? /^[\t ]*(?!\/\/)[^"\r\n]*\bhttp\.ListenAndServe\(\s*":(\d+)"/gm : /^[\t ]*port\s*=\s*(\d+)(?=\s*(?:#|$))/gm;
    const matches = [...raw.matchAll(pattern)];
    if (simple[2] && !matches.length) {
      const calls = [...raw.matchAll(/^\s*(?!\/\/)[^"\r\n]*\bhttp\.ListenAndServe\(\s*([A-Za-z_]\w*)\s*,/gm)];
      if (calls.length === 1) {
        const key = calls[0][1];
        const defs = [...raw.matchAll(new RegExp(`^[\\t ]*const[\\t ]+${key}(?:[\\t ]+string)?[\\t ]*=[\\t ]*":(\\d+)"`, 'gm'))];
        if (defs.length === 1 && [...raw.matchAll(new RegExp(`\\b${key}\\b`, 'g'))].length === 2) matches.push(defs[0]);
      }
    }
    if (!simple[1] && !simple[2] && matches.length === 1) {
      const sections = [...raw.slice(0, matches[0].index).matchAll(/^\s*\[([^\]]+)\]/gm)];
      if (!['default', 'debug', 'global'].includes(sections.at(-1)?.[1])) throw new Error('Rocket 的端口不在当前 profile 中');
    }
    if (matches.length > 1) throw new Error('存在多个端口字面量');
    const m = matches[0];
    return { backend: m && target(root, file, kind, m.index + m[0].lastIndexOf(m[1]), m[1]) };
  }
  return {};
}

export function resolvePortWritebackTargets(context = {}) {
  const { projectDir, devCommand = '', composePath, overrideFile, processEnv = process.env } = context;
  const mode = context.mode || (composePath ? 'docker' : 'local');
  const result = {};
  let root, local, inspected, command, error;
  let runtimeSupport = context.localOverrideSupport;
  try {
    if (projectDir) root = fs.realpathSync(projectDir);
    if (dockerMode(mode)) {
      const base = composePath && fs.realpathSync(composePath);
      if (!root || !base || !inside(root, base)) throw new Error('Compose 文件超出项目目录');
      if (['COMPOSE_ENV_FILES', 'COMPOSE_DISABLE_ENV_FILE'].some(key => processEnv[key])) throw new Error('Compose 使用非默认环境文件配置');
      const hint = context.composeInspected;
      inspected = context.processEnv === undefined && hint?.baseFile === base && hint.overrideFile === resolveComposeOverride(composePath, overrideFile) ?
        hint : inspectComposeFile(composePath, { overrideFile, projectEnv: processEnv });
    } else if (['local', 'hybrid'].includes(mode) && root) {
      const workingDir = path.resolve(root, context.cwd || '.');
      runtimeSupport ||= planLocalLaunch({ projectDir: workingDir, devCommand }, context.localDetected || {}).localOverrideSupport;
      command = splitPortCommand(devCommand.trim(), workingDir);
      local = localTargets(root, context, command.cwd, command.body, processEnv);
    }
  } catch (err) { if (err.code !== 'ENOENT') error = err.message; }
  const contextKey = sha(JSON.stringify([root, mode, dockerMode(mode) ? path.resolve(composePath || '.') : devCommand.trim(),
    dockerMode(mode) ? inspected?.overrideFile || overrideFile || '' : command?.cwd || context.cwd || root]));
  for (const role of portRoles) {
    const fallback = dockerMode(mode) ? inspected?.composePortSupport?.[role] === 'env' ? 'env' : 'none' : runtimeSupport?.[role] || 'none';
    try {
      if (error) throw new Error(error);
      const hit = dockerMode(mode) ? composeTarget(root, context, role, inspected) : local?.[role];
      result[role] = { writable: Boolean(hit), supportKind: hit ? 'file' : fallback, reason: hit ? '' : '没有可证明的文件端口来源', contextKey, target: hit || null };
    } catch (err) {
      result[role] = { writable: false, supportKind: 'unsupported', reason: err.message, contextKey, target: null };
    }
  }
  const [a, b] = portRoles.map(role => result[role].target);
  if (a && b && (a.key && a.key === b.key || a.file === b.file && a.startOffset < b.endOffset && b.startOffset < a.endOffset)) {
    for (const role of portRoles) Object.assign(result[role], { writable: false, supportKind: 'unsupported', target: null, reason: '两侧共用同一端口定义' });
  }
  return result;
}

const apiKey = /^(?:(?:VITE|NEXT_PUBLIC|NUXT_PUBLIC|REACT_APP|VUE_APP)_[A-Z0-9_]*(?:API|BACKEND|PROXY|TARGET|SERVER)[A-Z0-9_]*(?:URL|BASE|HOST|PORT)|API_BASE_URL|API_URL|API_PROXY|API_TARGET|BACKEND_URL|BACKEND_BASE_URL|BACKEND_API_URL|BACKEND_PORT|API_PORT)$/;

function urlPort(value, port) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.port !== String(port)) return null;
    // Require an exact authority in the source, not a URL that normalizes into one.
    const authority = /^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):)(\d+)(?=$|[/?#])/i.exec(value);
    return authority?.[2] === String(port) ? authority[1].length : null;
  } catch { return null; }
}

export function syncBackendProxyReferences({ projectDir, frontendDir, oldBackendPort, newBackendPort, proxyEntries }) {
  const skip = reason => ({ patches: [], proxySkippedReason: reason });
  if (!frontendDir || !portNumber(newBackendPort)) return skip('未确认前端目录或后端宿主机端口无效');
  const trackedPorts = new Set(proxyEntries?.map(p => p.lastWrittenPort));
  if (trackedPorts.size && (trackedPorts.size !== 1 || !trackedPorts.has(oldBackendPort))) {
    const groups = [...trackedPorts].map(port => syncBackendProxyReferences({ projectDir, frontendDir, oldBackendPort: port,
      newBackendPort, proxyEntries: proxyEntries.filter(p => p.lastWrittenPort === port) }));
    return { patches: groups.flatMap(group => group.patches), proxySkippedReason: groups.map(group => group.proxySkippedReason).find(Boolean) || '' };
  }
  if (!portNumber(oldBackendPort) || (!proxyEntries && oldBackendPort === newBackendPort)) return skip('后端宿主机端口未变或无效');
  const root = fs.realpathSync(projectDir);
  let front;
  try { front = fs.realpathSync(path.resolve(root, frontendDir)); }
  catch { return skip('前端配置目录不存在'); }
  if (!inside(root, front)) return skip('前端目录超出项目边界');
  const props = ['vite', 'nuxt', 'next', 'vue', 'webpack', 'astro', 'craco'].flatMap(name => ['js', 'ts', 'mjs', 'cjs'].map(ext => `${name}.config.${ext}`));
  const envs = ['.env', '.env.local', '.env.development', '.env.development.local'];
  const files = new Set([...props, ...envs, 'nginx.conf', 'conf/nginx.conf'].map(name => path.join(front, name)));
  for (const name of envs) files.add(path.join(root, name));
  for (const dir of ['docker', 'deploy']) {
    const base = path.join(front, dir);
    try {
      if (!inside(root, fs.realpathSync(base))) continue;
      for (const name of fs.readdirSync(base)) if (/^nginx.*\.conf$/.test(name)) files.add(path.join(base, name));
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  const patches = [];
  const scanned = new Set();
  const restored = new Set();
  for (const file of files) {
    // Restore is limited to the files tracked at the time of the original edit.
    if (proxyEntries && !proxyEntries.some(p => p.file === path.relative(root, file))) continue;
    const source = optional(root, file);
    if (!source || scanned.has(source.file)) continue;
    scanned.add(source.file);
    const add = (kind, key, value, at, nodeContext, allowNumber = false) => {
      const delta = allowNumber && value === String(oldBackendPort) ? 0 : urlPort(value, oldBackendPort);
      if (delta === null) return;
      const token = String(oldBackendPort);
      const contextHash = sha(JSON.stringify([kind, key, nodeContext, value.slice(0, delta) + ':PORT:' + value.slice(delta + token.length)]));
      const hit = target(root, source, kind, at + delta, token, { key, contextHash });
      if (hit) patches.push({ ...hit, nextPort: newBackendPort, proxy: true });
    };
    if (envs.includes(path.basename(file))) {
      const defs = envAssignments(source.text);
      for (const def of defs.filter(d => apiKey.test(d.key) && defs.filter(k => k.key === d.key).length === 1)) {
        add('proxy-dotenv', def.key, def.value, def.at, '', /_PORT$/.test(def.key));
      }
    } else if (file.endsWith('.conf')) {
      const stack = [];
      for (const m of source.text.matchAll(/#[^\r\n]*|([^{};#]+?)\s*([{};])|([{}])/g)) {
        if (m[0].startsWith('#')) continue;
        const delimiter = m[2] || m[3];
        const statement = (m[1] || '').trim();
        if (delimiter === '{') stack.push(statement);
        if (delimiter === '}') stack.pop();
        const pass = /^proxy_pass\s+(\S+)$/.exec(statement);
        if (delimiter === ';' && pass && stack.some(s => /^location\s/.test(s))) {
          const value = unquote(pass[1]) ?? pass[1];
          add('proxy-nginx', 'proxy_pass', value, m.index + m[0].indexOf(pass[1]) + (value === pass[1] ? 0 : 1), stack.join('/'));
        }
      }
    } else {
      for (const prop of jsProperties(source.text)) {
        const value = unquote(prop.value?.raw);
        const scope = prop.scope.map(s => s.name).filter(Boolean);
        const allowed = !prop.scope.some(frame => frame.uncertain) && (
          prop.key === 'proxy' && (scope.includes('routeRules') || prop.scope.length <= 2) ||
          prop.key === 'destination' && scope.some(key => /^(?:rewrites|redirects)$/.test(key)) ||
          prop.key === 'target' && scope.some(key => /^(?:proxy|devProxy|routeRules|proxyTable)$/.test(key)) ||
          scope.includes('proxy') && prop.key.startsWith('/'));
        if (allowed && value && [',', '}'].includes(prop.end)) add('proxy-js', prop.key, value, prop.value.at + 1, scope.join('/'));
      }
    }
  }
  const unique = patches.filter(p => patches.filter(other => other.file === p.file && other.contextHash === p.contextHash).length === 1);
  const selected = !proxyEntries ? unique : unique.flatMap(p => {
    const entry = proxyEntries.find(e => e.file === p.relFile && e.kind === p.kind && e.key === p.key && e.contextHash === p.contextHash && e.lastWrittenPort === p.currentPort);
    if (!entry || !portNumber(entry.originalPort)) return [];
    restored.add(entry);
    return entry.originalPort === p.currentPort ? [] : [{ ...p, nextPort: entry.originalPort }];
  });
  return { patches: selected, proxySkippedReason: proxyEntries && restored.size < proxyEntries.length ? '部分代理节点已手工修改、迁移或不可验证，保留现状' :
    selected.length ? '' : '未找到可验证的本机后端代理引用' };
}

function prepare(root, patches) {
  const groups = new Map();
  for (const patch of patches) {
    if (!groups.has(patch.file)) groups.set(patch.file, []);
    groups.get(patch.file).push(patch);
  }
  return [...groups].map(([file, list]) => {
    const source = readSource(root, file);
    let cursor = 0;
    const chunks = [];
    for (const p of list.sort((a, b) => a.startOffset - b.startOffset)) {
      if (p.startOffset < cursor || source.hash !== p.fileSha256 || source.stat.dev !== p.dev || source.stat.ino !== p.ino ||
          !portNumber(p.nextPort) || source.buf.subarray(p.startOffset, p.endOffset).toString() !== p.rawToken) {
        throw new Error(`端口补丁重叠或原文已变动：${p.relFile}`);
      }
      const nextToken = p.nextToken ?? String(p.nextPort);
      if (!/^\d+$/.test(nextToken) || portNumber(nextToken) !== p.nextPort) throw new Error(`无效的端口替换值：${p.relFile}`);
      chunks.push(source.buf.subarray(cursor, p.startOffset), Buffer.from(nextToken));
      cursor = p.endOffset;
    }
    chunks.push(source.buf.subarray(cursor));
    return { ...source, mode: source.stat.mode & 0o777, after: Buffer.concat(chunks), patches: list };
  });
}

function replaceFile(file, buf, mode) {
  const tmp = path.join(path.dirname(file), `.open-easy-sync.${process.pid}.${randomUUID()}.tmp`);
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    try {
      fs.writeFileSync(fd, buf);
      fs.fchmodSync(fd, mode);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
}

function validateCompose(context, files, patches) {
  if (!dockerMode(context.mode) || !patches.some(p => !p.proxy)) return;
  const before = inspectComposeFile(context.composePath, { overrideFile: context.overrideFile, projectEnv: context.processEnv,
    readFile: file => fs.readFileSync(file, 'utf8') });
  const overlay = new Map(files.map(file => [file.file, file.after.toString('utf8')]));
  const after = inspectComposeFile(context.composePath, { overrideFile: context.overrideFile, projectEnv: context.processEnv,
    readFile: file => overlay.get(fs.realpathSync(file)) ?? fs.readFileSync(file, 'utf8') });
  const signature = (inspection, edits) => JSON.stringify(inspection.parsedServices.map(s => [s.name, s.role, s.ports.map(p => {
    const edit = edits.find(e => e.serviceName === s.name && p.host === e.currentPort && !p.isDynamic);
    return [edit?.nextPort ?? p.host, p.container, p.hostIp, p.protocol, p.isDynamic, p.unresolved];
  })]));
  if (!before.sourceValid || !after.sourceValid || signature(before, patches) !== signature(after, [])) throw new Error('Compose 写后重解析不匹配预期发布端口');
}

// The caller holds the canonical project lock while detecting, planning and
// committing. No await separates file replacement from the Store commit.
export function commitPortPatches(context, patches, save) {
  const written = [];
  const rollbackFailedFiles = [];
  let root;
  try {
    root = patches.length ? fs.realpathSync(context.projectDir) : '';
    if (patches.some(p => p.role)) {
      const current = resolvePortWritebackTargets({ ...context, composeInspected: undefined });
      for (const p of patches.filter(p => p.role)) {
        const hit = current[p.role].target;
        if (!hit || ['file', 'dev', 'ino', 'startOffset', 'endOffset', 'fileSha256'].some(key => p[key] !== hit[key])) throw new Error(`提交前生效端口来源已变动：${p.relFile}`);
      }
    }
    const files = prepare(root, patches);
    validateCompose(context, files, patches);
    const hashes = new Map(files.map(f => [f.file, sha(f.after)]));
    for (const f of files) {
      const current = readSource(root, f.file);
      if (current.file !== f.file || current.stat.dev !== f.stat.dev || current.stat.ino !== f.stat.ino || current.hash !== f.hash) throw new Error(`写入前文件已变动：${f.file}`);
      replaceFile(f.file, f.after, f.mode);
      written.push(f);
    }
    // save may re-inspect the committed bytes but must remain synchronous.
    invalidatePortCache(context.projectDir);
    invalidateComposeCache();
    const value = save(hashes);
    if (!value) throw new Error('配置记录不存在或保存失败');
    return { success: true, value, syncedFiles: files.filter(f => f.patches.some(p => !p.proxy)).map(f => path.relative(root, f.file)),
      proxySyncedFiles: files.filter(f => f.patches.some(p => p.proxy)).map(f => path.relative(root, f.file)), rollbackFailedFiles };
  } catch (err) {
    for (const f of written.reverse()) {
      try {
        const current = readSource(root, f.file);
        if (current.file !== f.file || current.hash !== sha(f.after)) throw new Error('文件在回滚前被外部修改');
        replaceFile(f.file, f.buf, f.mode);
      } catch { rollbackFailedFiles.push(path.relative(root, f.file)); }
    }
    return { success: false, error: err.message, syncedFiles: [], proxySyncedFiles: [], rollbackFailedFiles };
  } finally {
    invalidatePortCache(context.projectDir);
    invalidateComposeCache();
  }
}

export function planPortFileUpdate({ context, targets, previous, updates, frontendDir, backendPort, runtimeBackendPort }) {
  const origins = structuredClone(previous.portWritebackOrigins || {});
  const patches = [];
  const resolution = updates.portSyncResolution;
  let proxySkippedReason = '';
  let changed = false;
  for (const role of portRoles) {
    const field = portField(role, 'custom');
    if (!Object.hasOwn(updates, field)) continue;
    const { target: hit, contextKey, supportKind } = targets[role];
    const origin = origins[role];
    const requested = updates[field];
    if (requested == null && resolution === 'keep-manual') {
      delete origins[role];
      changed ||= Boolean(origin);
      continue;
    }
    const runtimeOrigin = origin?.kind === 'runtime-proxy';
    const drift = origin && (runtimeOrigin ? Boolean(hit) || origin.contextKey !== contextKey :
      !hit || origin.contextKey !== contextKey || origin.file !== hit.relFile || origin.kind !== hit.kind || origin.key !== hit.key ||
      (origin.lastWrittenHash !== hit.fileSha256 && origin.lastWrittenPort !== hit.currentPort));
    const sameSource = hit && origin?.file === hit.relFile && origin.kind === hit.kind && origin.key === hit.key;
    if (drift && !(resolution === 'force-restore' && requested == null && sameSource)) {
      return { success: false, code: 'WRITEBACK_DRIFT', error: '检测到源文件已被手工修改或启动配置已切换', drift: {
        role, file: origin.file ?? origin.proxyEntries?.[0]?.file, originPort: origin.originalPort ?? null, lastWrittenPort: origin.lastWrittenPort,
        currentFilePort: hit?.currentPort ?? null, reason: !hit ? 'target-unavailable' : origin.contextKey !== contextKey || !sameSource ? 'context-changed' : 'port-changed'
      } };
    }
    if (requested != null && supportKind === 'unsupported' && requested !== previous[field]) throw new Error(targets[role].reason || '无法安全修改端口');
    const nextPort = requested ?? origin?.originalPort;
    const writePort = hit && nextPort && nextPort !== hit.currentPort;
    if (writePort) patches.push({ ...hit, nextPort, role, nextToken: requested == null ? origin?.originalToken : undefined });
    if (role === 'backend' && !hit && (requested !== previous[field] || runtimeOrigin)) {
      const from = runtimeOrigin && requested == null ? origin.lastWrittenPort : backendPort;
      if (from !== runtimeBackendPort && portNumber(from) && portNumber(runtimeBackendPort)) {
        const proxy = syncBackendProxyReferences({ projectDir: context.projectDir, frontendDir,
          oldBackendPort: from, newBackendPort: runtimeBackendPort, proxyEntries: requested == null ? origin?.proxyEntries || [] : undefined });
        patches.push(...proxy.patches);
        proxySkippedReason = proxy.proxySkippedReason;
        if (requested != null && proxy.patches.length) {
          // Track only the proxy nodes we wrote. A CLI/env port has no backing
          // port file, original token, or disk baseline to fabricate.
          origins[role] = { kind: 'runtime-proxy', contextKey, lastWrittenPort: runtimeBackendPort, proxyEntries: origin?.proxyEntries || [] };
          changed = true;
        }
      } else proxySkippedReason = '没有可验证的新旧后端宿主机端口，保留代理配置';
    }
    if (role === 'backend' && hit && (writePort || origin && requested == null)) {
      const from = origin && requested == null ? origin.lastWrittenPort : backendPort ?? hit.currentPort;
      const to = nextPort ?? context.detectedBackendPort;
      if (from !== to) {
        const restoring = requested == null;
        const proxy = syncBackendProxyReferences({ projectDir: context.projectDir, frontendDir,
          oldBackendPort: from, newBackendPort: to, proxyEntries: restoring ? origin?.proxyEntries || [] : undefined });
        // A shared dotenv key may be both the port source and a proxy value.
        patches.push(...proxy.patches.filter(p => !patches.some(q => q.file === p.file && q.startOffset === p.startOffset && q.endOffset === p.endOffset)));
        proxySkippedReason = proxy.proxySkippedReason;
      }
    }
    if (requested == null && origin) { delete origins[role]; changed = true; }
    else if (hit && requested != null && (origin || requested !== hit.currentPort)) {
      changed = true;
      origins[role] = { originalPort: origin?.originalPort ?? hit.currentPort, originalToken: origin?.originalToken ?? hit.rawToken,
        lastWrittenPort: requested, lastWrittenHash: hit.fileSha256, file: hit.relFile, kind: hit.kind, key: hit.key, contextKey,
        proxyEntries: origin?.proxyEntries || [] };
    }
  }
  return { patches, proxySkippedReason, originsForCommit(hashes) {
    if (!changed) return undefined;
    const relHashes = new Map([...hashes].map(([file, hash]) => [path.relative(fs.realpathSync(context.projectDir), file), hash]));
    for (const role of portRoles) {
      const origin = origins[role];
      if (!origin) continue;
      if (origin.file && relHashes.has(origin.file)) origin.lastWrittenHash = relHashes.get(origin.file);
      if (role !== 'backend') continue;
      for (const patch of patches.filter(p => p.proxy)) {
        const previous = origin.proxyEntries.find(e => e.file === patch.relFile && e.contextHash === patch.contextHash);
        origin.proxyEntries = origin.proxyEntries.filter(e => e !== previous);
        origin.proxyEntries.push({ file: patch.relFile, kind: patch.kind, key: patch.key, contextHash: patch.contextHash,
          originalPort: previous?.originalPort ?? patch.currentPort, lastWrittenPort: patch.nextPort, lastWrittenHash: relHashes.get(patch.relFile) });
      }
    }
    return origins;
  } };
}
