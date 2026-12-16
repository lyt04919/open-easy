import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const EXEC_ENV = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`
};

function hasAppOrCli(appNames = [], cliBins = []) {
  const homeApps = path.join(os.homedir(), 'Applications');
  for (const appName of appNames) {
    if (fs.existsSync(path.join('/Applications', appName)) || fs.existsSync(path.join(homeApps, appName))) {
      return true;
    }
  }
  for (const bin of cliBins) {
    if (
      fs.existsSync(path.join('/opt/homebrew/bin', bin)) ||
      fs.existsSync(path.join('/usr/local/bin', bin)) ||
      fs.existsSync(path.join('/usr/bin', bin))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Detects locally installed editors and terminal emulators using fast filesystem checks.
 */
export function detectInstalledTools() {
  return {
    editors: {
      code: hasAppOrCli(['Visual Studio Code.app'], ['code']),
      cursor: hasAppOrCli(['Cursor.app'], ['cursor']),
      idea: hasAppOrCli(['IntelliJ IDEA.app', 'IntelliJ IDEA Ultimate.app', 'IntelliJ IDEA CE.app'], ['idea']),
      webstorm: hasAppOrCli(['WebStorm.app'], ['webstorm']),
      zed: hasAppOrCli(['Zed.app'], ['zed'])
    },
    terminals: {
      terminal: process.platform === 'darwin' ? fs.existsSync('/System/Applications/Utilities/Terminal.app') : true,
      iterm: hasAppOrCli(['iTerm.app', 'iTerm2.app'], []),
      warp: hasAppOrCli(['Warp.app'], []),
      ghostty: hasAppOrCli(['Ghostty.app'], ['ghostty'])
    }
  };
}

/**
 * Opens a specific file (e.g. docker-compose.yml) in the user's preferred editor.
 */
export async function openFileInEditor(filePath, editor = 'code') {
  return await openInEditor(filePath, editor);
}

const ALLOWED_SHELLS = new Set(['sh', 'bash', 'zsh', 'ash']);

function shellSingleQuote(val) {
  return `'${String(val).replace(/'/g, "'\\''")}'`;
}

function formatShellToken(val) {
  const str = String(val || '');
  return /^[a-zA-Z0-9_.-]+$/.test(str) ? str : shellSingleQuote(str);
}

function escapeAppleScript(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

function runBin(file, args) {
  return execFileAsync(file, args, { timeout: 10000, env: EXEC_ENV });
}

/**
 * Open project folder in specified editor (VS Code, Cursor, IntelliJ IDEA, WebStorm, Zed)
 */
export async function openInEditor(projectPath, editor = 'code') {
  if (!projectPath || !fs.existsSync(projectPath)) {
    throw new Error(`路径不存在: ${projectPath}`);
  }

  const ed = (editor || 'code').toLowerCase();
  try {
    if (ed === 'cursor') {
      try {
        await runBin('cursor', [projectPath]);
      } catch {
        await runBin('open', ['-a', 'Cursor', projectPath]);
      }
    } else if (ed === 'idea') {
      try {
        await runBin('idea', [projectPath]);
      } catch {
        try {
          await runBin('open', ['-a', 'IntelliJ IDEA', projectPath]);
        } catch {
          await runBin('open', ['-a', 'IntelliJ IDEA Ultimate', projectPath]);
        }
      }
    } else if (ed === 'webstorm') {
      try {
        await runBin('webstorm', [projectPath]);
      } catch {
        await runBin('open', ['-a', 'WebStorm', projectPath]);
      }
    } else if (ed === 'zed') {
      try {
        await runBin('zed', [projectPath]);
      } catch {
        await runBin('open', ['-a', 'Zed', projectPath]);
      }
    } else {
      // Default to VS Code
      try {
        await runBin('code', [projectPath]);
      } catch {
        await runBin('open', ['-a', 'Visual Studio Code', projectPath]);
      }
    }
    return { success: true, editor: ed };
  } catch (err) {
    throw new Error(`无法打开编辑器: ${err.message}`);
  }
}

/**
 * Open project folder in specified macOS Terminal (Terminal.app, iTerm2, Warp, Ghostty)
 */
export async function openInTerminal(projectPath, terminal = 'terminal') {
  if (!projectPath || !fs.existsSync(projectPath)) {
    throw new Error(`路径不存在: ${projectPath}`);
  }

  const term = (terminal || 'terminal').toLowerCase();
  try {
    if (term === 'iterm' || term === 'iterm2') {
      try {
        await runBin('open', ['-a', 'iTerm', projectPath]);
      } catch {
        await runBin('open', ['-a', 'iTerm2', projectPath]);
      }
    } else if (term === 'warp') {
      await runBin('open', ['-a', 'Warp', projectPath]);
    } else if (term === 'ghostty') {
      await runBin('open', ['-a', 'Ghostty', projectPath]);
    } else {
      await runBin('open', ['-a', 'Terminal', projectPath]);
    }
    return { success: true, terminal: term };
  } catch (err) {
    // Fallback to native Terminal.app
    try {
      await runBin('open', ['-a', 'Terminal', projectPath]);
      return { success: true, terminal: 'terminal', fallback: true };
    } catch {
      throw new Error(`无法打开终端: ${err.message}`);
    }
  }
}

/**
 * Reveal project folder in macOS Finder
 */
export async function showInFinder(projectPath) {
  const trimmed = typeof projectPath === 'string' ? projectPath.trim() : '';
  if (!trimmed || !fs.existsSync(trimmed)) {
    throw new Error(`路径不存在: ${projectPath}`);
  }

  try {
    const normalized = trimmed.replace(/\/+$/, '');
    const isAppOrFile = normalized.toLowerCase().endsWith('.app') || fs.statSync(trimmed).isFile();
    await runBin('open', isAppOrFile ? ['-R', normalized] : [trimmed]);
    return { success: true };
  } catch (err) {
    throw new Error(`无法在访达中打开: ${err.message}`);
  }
}

async function runCommandInTerminal(command, terminal = 'terminal') {
  const term = (terminal || 'terminal').toLowerCase();
  const escaped = escapeAppleScript(command);

  if (term === 'iterm' || term === 'iterm2') {
    const itermScript = `tell application "iTerm"
      activate
      try
        tell current window
          create tab with default profile
          tell current session
            write text "${escaped}"
          end tell
        end tell
      on error
        create window with default profile
        tell current session of current window
          write text "${escaped}"
        end tell
      end try
    end tell`;
    try {
      await runBin('osascript', ['-e', itermScript]);
      return { success: true, terminal: 'iterm' };
    } catch {
      // Fallback below
    }
  } else if (term === 'warp') {
    try {
      const warpScript = `tell application "Warp" to activate
      delay 0.2
      tell application "System Events"
        keystroke "${escaped}"
        key code 36
      end tell`;
      await runBin('osascript', ['-e', warpScript]);
      return { success: true, terminal: 'warp' };
    } catch {
      // Fallback below
    }
  } else if (term === 'ghostty') {
    try {
      try {
        await runBin('ghostty', ['-e', 'sh', '-c', command]);
        return { success: true, terminal: 'ghostty' };
      } catch {
        const ghosttyScript = `tell application "Ghostty" to activate
        delay 0.2
        tell application "System Events"
          keystroke "${escaped}"
          key code 36
        end tell`;
        await runBin('osascript', ['-e', ghosttyScript]);
        return { success: true, terminal: 'ghostty' };
      }
    } catch {
      // Fallback below
    }
  }

  const appleScript = `tell application "Terminal"
    activate
    do script "${escaped}"
  end tell`;

  try {
    await runBin('osascript', ['-e', appleScript]);
    return { success: true, terminal: 'terminal' };
  } catch (err) {
    throw new Error(`无法进入容器终端: ${err.message}`);
  }
}

/**
 * Open macOS Terminal and attach to running Docker container shell
 */
export async function execInTerminal(containerName, preferredShell = 'sh', terminal = 'terminal') {
  if (!containerName) {
    throw new Error('容器名称不能为空');
  }

  const cleanName = containerName.replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanName) {
    throw new Error('容器名称不能为空');
  }
  const safeShell = ALLOWED_SHELLS.has(String(preferredShell || '').trim().toLowerCase())
    ? String(preferredShell).trim().toLowerCase()
    : 'sh';
  const command = safeShell === 'sh'
    ? `docker exec -it ${cleanName} sh`
    : `docker exec -it ${cleanName} ${safeShell} || docker exec -it ${cleanName} sh`;
  return await runCommandInTerminal(command, terminal);
}

/**
 * Build database interactive CLI command string
 */
export function buildDbShellCommand(containerName, dbInfo = {}) {
  if (!containerName) {
    throw new Error('容器名称不能为空');
  }

  const cleanName = containerName.replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanName) {
    throw new Error('容器名称不能为空');
  }
  const type = (dbInfo.type || '').toLowerCase();
  const user = formatShellToken(dbInfo.user || (type === 'mysql' || type === 'mariadb' ? 'root' : 'postgres'));
  const password = dbInfo.password ? String(dbInfo.password) : '';
  const rawDb = dbInfo.database || dbInfo.db || (type === 'postgres' ? 'postgres' : '');
  const database = rawDb ? formatShellToken(rawDb) : '';

  if (type === 'postgres' || type === 'postgresql') {
    const envArg = password ? `-e PGPASSWORD=${shellSingleQuote(password)} ` : '';
    const dbArg = database ? ` -d ${database}` : '';
    return `docker exec -it ${envArg}${cleanName} psql -U ${user}${dbArg}`;
  } else if (type === 'mysql' || type === 'mariadb') {
    const passArg = password ? ` -p${shellSingleQuote(password)}` : '';
    const dbArg = database ? ` ${database}` : '';
    return `docker exec -it ${cleanName} mysql -u ${user}${passArg}${dbArg}`;
  } else if (type === 'redis') {
    const authArg = password ? ` -a ${shellSingleQuote(password)}` : '';
    return `docker exec -it ${cleanName} redis-cli${authArg}`;
  } else if (type === 'mongo' || type === 'mongodb') {
    return `docker exec -it ${cleanName} mongosh`;
  }
  return `docker exec -it ${cleanName} sh`;
}

/**
 * Open database interactive CLI in terminal (psql, mysql, redis-cli, mongosh)
 */
export async function execDbShellInTerminal(containerName, dbInfo = {}, terminal = 'terminal') {
  const command = buildDbShellCommand(containerName, dbInfo);
  return await runCommandInTerminal(command, terminal);
}

/**
 * Resolves the host working directory for running project scripts (supports both compose files and local-only folders).
 */
export function resolveScriptWorkingDir({ composePath = '', projectDir = '' } = {}) {
  if (projectDir && fs.existsSync(projectDir)) {
    try {
      if (fs.statSync(projectDir).isDirectory()) {
        return projectDir;
      }
    } catch {}
  }
  if (composePath && fs.existsSync(composePath)) {
    try {
      return fs.statSync(composePath).isDirectory() ? composePath : path.dirname(composePath);
    } catch {}
  }
  throw new Error('未找到项目配置文件或目录');
}

/**
 * Runs a user-defined project script command inside either the host project directory
 * or a specific running Compose service container in the user's preferred terminal.
 */
export async function runScriptInTerminal({
  composePath,
  projectDir = '',
  command,
  target = 'host',
  service = '',
  terminal = 'terminal'
}) {
  const cmd = String(command || '').trim();
  if (!cmd) {
    throw new Error('命令不能为空');
  }

  if (target === 'container' && service) {
    if (!composePath || !fs.existsSync(composePath) || fs.statSync(composePath).isDirectory()) {
      throw new Error('未找到项目配置文件');
    }
    const cleanSvc = String(service).trim().replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!cleanSvc) {
      throw new Error('目标微服务名称无效');
    }
    const composeDir = path.dirname(composePath);
    const fullCmd = `cd ${shellSingleQuote(composeDir)} && docker compose -f ${shellSingleQuote(composePath)} exec ${cleanSvc} sh -lc ${shellSingleQuote(cmd)}`;
    return await runCommandInTerminal(fullCmd, terminal);
  }

  const workingDir = resolveScriptWorkingDir({ composePath, projectDir });
  const hostCmd = `cd ${shellSingleQuote(workingDir)} && ${cmd}`;
  return await runCommandInTerminal(hostCmd, terminal);
}
