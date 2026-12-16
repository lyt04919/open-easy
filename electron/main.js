import { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, globalShortcut, Notification, screen, protocol, nativeTheme } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkOrbStatus,
  ensureOrbRunning,
  getProjectRuntimeStatus,
  getBatchProjectsRuntimeStatus,
  startProject,
  stopProject,
  restartProject,
  rebuildProjectStream,
  buildComposeWatchCommand,
  pullProject,
  resetProjectVolumes,
  getProjectLogs,
  sleepAllProjects,
  pruneSystem,
  getDockerDiskUsage,
  pruneDockerResources,
  getComposeContent,
  getStats,
  getOrbStackDeployedProjects,
  getProjectResourceUsage,
  getProjectEnv,
  saveProjectEnv,
  startService,
  stopService,
  restartService,
  startMiddlewareServices,
  stopMiddlewareServices,
  composePublishesEndpoint,
  composeRunningPublications,
  getProjectGitInfo,
  dumpDatabase,
  restoreDatabase
} from './services/orbManager.js';
import { backupDirectory, getDumpDir, listDatabaseBackups } from './services/dbTransfer.js';
import { checkPortConflict, checkPortsConflict, killProcess, listAllOccupiedPorts } from './services/portDiagnostics.js';
import {
  openInEditor,
  openFileInEditor,
  openInTerminal,
  showInFinder,
  execInTerminal,
  execDbShellInTerminal,
  detectInstalledTools,
  runScriptInTerminal
} from './services/editorOpener.js';
import { detectLocalProject, detectComposeBuildInfo, checkSourceStale } from './services/projectDetector.js';
import { devProcessManager } from './services/devProcessManager.js';
import { parseGitHubUrl, fetchGitHubRepoMeta, fetchGitHubReadme, parseGitRemoteOrigin } from './services/githubMetadata.js';
import { scanWorkspaceDirectory, detectDesktopAppProject } from './services/portfolioScanner.js';
import { extractMacAppIcon } from './services/macAppIcon.js';

import { waitForReady, pingRoute, probeLocalReadiness } from './services/healthChecker.js';
import { store, ICON_SCHEME, resolveIconFile, projectPortUrl } from './services/store.js';
import { composeOptions, inspectProjectCompose, inspectProjectPorts, trustedPortUpdates, updateProjectPortConfig } from './services/projectPorts.js';
import { extractConflictPort, findProjectIdentity } from '../shared/portConflictPlanner.js';
import { isContainerRunning, isAllowedExternalUrl, resolveDirectoryPath } from './services/securityUtils.js';
import { createBrowserLaunchGate } from './services/browserLaunchGate.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: ICON_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: false
    }
  }
]);

const composeLaunchPorts = new Map();

function composeConfigFor(composePath, id) {
  const projects = store.getProjects();
  const identified = id && projects.find((p) => p.id === id);
  if (identified) return { ...identified };
  const project = projects.find((p) => composePath && p.composePath === composePath);
  const item = project || store.getPortfolioItems().find((p) => composePath && p.composePath === composePath && !projects.some((linked) => linked.id === p.linkedProjectId));
  return { ...item, composePath: composePath || '' };
}

function portsDiffer(a, b) {
  return Boolean(a && b && (a.frontendPort !== b.frontendPort || a.backendPort !== b.backendPort));
}

function composeSnapshotKey({ composePath, overrideFile }) {
  return `${composePath}::${overrideFile || ''}`;
}

function freezePlan(plan) {
  const freeze = value => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  return freeze(structuredClone(plan));
}

function composePlanSnapshot(project) {
  return freezePlan(inspectProjectPorts({ ...project, launchMode: 'docker' }).composePlan);
}

function rememberComposePorts(projectOrPlan, serviceName, publications) {
  const plan = projectOrPlan.services && projectOrPlan.effectivePorts ? projectOrPlan : composePlanSnapshot(projectOrPlan);
  const key = composeSnapshotKey(plan);
  const selected = serviceName ? { [serviceName]: plan.services[serviceName] } : plan.services;
  const previous = serviceName ? composeLaunchPorts.get(key)?.services : {};
  const services = Object.assign(Object.create(null), previous);
  for (const [name, wanted] of Object.entries(selected)) {
    if (!wanted) continue;
    // If ps is unavailable, use the pre-operation plan; if it reports a
    // running instance, use its actual publications (even an empty list).
    services[name] = publications ? publications[name] : wanted;
  }
  const roles = Object.fromEntries(Object.entries(plan.roleServices).map(([role, name]) => [role, services[name]?.[0]?.host ?? null]));
  composeLaunchPorts.set(key, freezePlan({ composePath: plan.composePath, overrideFile: plan.overrideFile, services, roles, capturedAt: Date.now() }));
}

function composePortsNeedRestart(plan, snapshot, serviceName) {
  if (!Object.values(plan.portSupport || {}).some(support => ['env', 'file'].includes(support))) return false;
  // Compose may report both wildcard address families for a single default
  // publication. Compare explicit host IPs exactly; require IPv4 for default.
  const matches = (actual, wanted) => {
    const published = wanted.filter(p => p.host != null);
    const identity = (a, b) => a.host === b.host && a.container === b.container && (a.protocol || 'tcp') === (b.protocol || 'tcp');
    const wildcard = ip => !ip || ip === '0.0.0.0';
    const host = ip => (ip || '').replace(/^\[|\]$/g, '');
    return published.every(p => actual.some(a => identity(a, p) && (p.hostIp ? host(a.hostIp) === host(p.hostIp) : wildcard(a.hostIp)))) &&
      actual.filter(a => a.host != null).every(a => wanted.some(p => (p.isDynamic ? identity(a, { ...p, host: a.host }) : identity(a, p)) &&
        (p.hostIp ? host(a.hostIp) === host(p.hostIp) : wildcard(a.hostIp) || host(a.hostIp) === '::')));
  };
  return Object.entries(plan.services).some(([name, wanted]) => (!serviceName || name === serviceName) &&
    (!snapshot?.services[name] || !matches(snapshot.services[name], wanted)));
}

function restartComposeOptions(project, launchPlanSnap = composePlanSnapshot(project), serviceName) {
  const snapshot = composeLaunchPorts.get(composeSnapshotKey(launchPlanSnap));
  return { overrideFile: launchPlanSnap.overrideFile, extraEnv: launchPlanSnap.env,
    forceRecreate: composePortsNeedRestart(launchPlanSnap, snapshot, serviceName) };
}

function runtimePortFields(dev, runtime, ports) {
  const wanted = ports.composePlan.effectivePorts;
  const dockerSnapshot = composeLaunchPorts.get(composeSnapshotKey(ports.composePlan));
  return {
    observedPort: dev.observedPort ?? null,
    observedUrl: dev.observedUrl || '',
    needsRestartForPorts: dev.running
      ? dev.watch ? composePortsNeedRestart(ports.composePlan, dockerSnapshot) || portsDiffer(dev.launchPorts, wanted) :
        portsDiffer(dev.launchPorts, ports.localPlan.launchPorts) || portsDiffer(dev.configuredPorts, ports.localPlan.configuredPorts)
      : ['docker', 'docker-watch'].includes(ports.context.mode) && runtime.status === 'running' && composePortsNeedRestart(ports.composePlan, dockerSnapshot)
  };
}

async function captureComposePorts(plan, serviceName) {
  const publications = await composeRunningPublications(plan.composePath, plan.overrideFile, plan.env).catch(() => null);
  rememberComposePorts(plan, serviceName, publications);
}

async function recoverComposePorts(plan) {
  if (composeLaunchPorts.has(composeSnapshotKey(plan))) return;
  const publications = await composeRunningPublications(plan.composePath, plan.overrideFile, plan.env).catch(() => null);
  if (publications && !composeLaunchPorts.has(composeSnapshotKey(plan))) rememberComposePorts(plan, undefined, publications);
}

function getProjectDir(p) {
  if (!p) return '';
  return p.projectDir || (p.composePath ? path.dirname(p.composePath) : '');
}

async function stopComposeIfRunning(composePath, overrideFile = '', extraEnv) {
  if (!composePath || !fs.existsSync(composePath)) return { stopped: false };
  const runtimeMap = await getBatchProjectsRuntimeStatus([composePath]);
  const runtime = runtimeMap[composePath];
  if (!runtime || runtime.status !== 'running') {
    return { stopped: false };
  }
  try {
    await stopProject(composePath, { overrideFile, extraEnv });
  } catch (err) {
    if (overrideFile) {
      await stopProject(composePath, { overrideFile: '' });
    } else {
      throw err;
    }
  }
  for (const key of composeLaunchPorts.keys()) if (key.startsWith(`${composePath}::`)) composeLaunchPorts.delete(key);
  return { stopped: true };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let tray = null;
let trayContextMenu = null;
let isQuitting = false;
const activeLogStreams = new Map();
let dockerEventsChild = null;
let dockerEventsRetryTimer = null;
let dockerEventsDebounceTimer = null;
let dockerEventsRetryDelayMs = 5000;

function stopDockerEventWatcher() {
  if (dockerEventsRetryTimer) {
    clearTimeout(dockerEventsRetryTimer);
    dockerEventsRetryTimer = null;
  }
  if (dockerEventsDebounceTimer) {
    clearTimeout(dockerEventsDebounceTimer);
    dockerEventsDebounceTimer = null;
  }
  if (dockerEventsChild) {
    try {
      dockerEventsChild.kill('SIGTERM');
    } catch {}
    dockerEventsChild = null;
  }
}

function scheduleDockerEventsRefresh() {
  if (dockerEventsDebounceTimer) clearTimeout(dockerEventsDebounceTimer);
  dockerEventsDebounceTimer = setTimeout(() => {
    updateTrayMenu();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('projects:refreshed');
    }
  }, 400);
}

function startDockerEventWatcher() {
  if (isQuitting || dockerEventsChild || process.env.CI) return;
  try {
    const child = spawn(
      'docker',
      [
        'events',
        '--filter',
        'type=container',
        '--filter',
        'event=start',
        '--filter',
        'event=stop',
        '--filter',
        'event=die',
        '--filter',
        'event=destroy',
        '--format',
        '{{json .}}'
      ],
      {
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`
        }
      }
    );
    dockerEventsChild = child;

    child.stdout.on('data', (chunk) => {
      dockerEventsRetryDelayMs = 5000;
      if (chunk.toString().trim()) {
        scheduleDockerEventsRefresh();
      }
    });

    child.on('error', () => {
      if (dockerEventsChild === child) dockerEventsChild = null;
    });

    child.on('close', () => {
      if (dockerEventsChild === child) {
        dockerEventsChild = null;
      }
      if (!isQuitting) {
        if (dockerEventsRetryTimer) clearTimeout(dockerEventsRetryTimer);
        dockerEventsRetryTimer = setTimeout(() => {
          dockerEventsRetryTimer = null;
          startDockerEventWatcher();
        }, dockerEventsRetryDelayMs);
        dockerEventsRetryDelayMs = Math.min(15000, dockerEventsRetryDelayMs + 5000);
      }
    });
  } catch {}
}

function stopLogStream(composePath) {
  if (composePath && activeLogStreams.has(composePath)) {
    const child = activeLogStreams.get(composePath);
    try {
      child.kill('SIGTERM');
    } catch {}
    activeLogStreams.delete(composePath);
  } else if (!composePath) {
    for (const [cp, child] of activeLogStreams.entries()) {
      try {
        child.kill('SIGTERM');
      } catch {}
    }
    activeLogStreams.clear();
  }
}

function toggleMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

function createTrayIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
  </svg>`;
  const icon = nativeImage.createFromBuffer(Buffer.from(svg));
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }
  return icon;
}

let startFromTray;
let stopFromTray;
const launching = new Map();
const canceledStarts = new Set();
const browserLaunchGate = createBrowserLaunchGate({
  probe: url => probeLocalReadiness(url, 1000),
  ownsListener: async (id, { port, host }) => devProcessManager.ownsListener(id, (await checkPortConflict(port, host)).pids),
  publishes: (plan, target) => composePublishesEndpoint(plan.composePath, plan.overrideFile, { ...target, serviceName: plan.entryService }, plan.env),
  open: url => shell.openExternal(url),
  canOpen: () => !isQuitting && store.getSettings().autoLaunchBrowser !== false
});

function checkStart(id) {
  if (isQuitting || canceledStarts.has(id)) throw new Error('启动已停止');
}

function runLaunch(id, launch) {
  if (launching.has(id)) return launching.get(id);
  browserLaunchGate.cancel(id);
  const task = Promise.resolve().then(launch).then(result => {
    if (isQuitting || canceledStarts.has(id)) return { success: false, canceled: true };
    if (result?.success) {
      try {
        result.usage = store.recordUse(id, 'start', result.mode || result.launched || 'local');
      } catch (err) {
        result.usageError = err.message;
      }
    }
    return result;
  }).finally(() => {
    launching.delete(id);
    canceledStarts.delete(id);
  });
  launching.set(id, task);
  return task;
}

function stopWorkspace() {
  const projects = store.getProjects();
  const linked = new Set(projects.map((p) => p.id));
  const standalone = store.getPortfolioItems()
    .filter((item) => !linked.has(item.linkedProjectId) && item.kind === 'service')
    .map((item) => ({ ...item, id: `portfolio:${item.id}` }));
  const targets = [...standalone, ...projects];
  for (const { id } of targets) {
    browserLaunchGate.cancel(id);
    if (launching.has(id)) canceledStarts.add(id);
  }
  return sleepAllProjects(targets, devProcessManager);
}

async function updateTrayMenu() {
  if (!tray) return;

  const storedProjects = store.getProjects();
  const menuItems = [
    {
      label: `Open-Easy 工作台 (${storedProjects.length} 个空间项目)`,
      enabled: false
    },
    { type: 'separator' }
  ];

  if (storedProjects.length === 0) {
    menuItems.push({
      label: '暂无项目 (点击打开工作台添加)',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    });
  } else {
    let runtimeMap = {};
    try {
      const composePaths = storedProjects.map((p) => p.composePath).filter(Boolean);
      if (composePaths.length > 0) {
        runtimeMap = await getBatchProjectsRuntimeStatus(composePaths);
      }
    } catch {}

    storedProjects.forEach((p) => {
      const projDir = getProjectDir(p);
      const devState = devProcessManager.getStatus(p.id);
      const isRunning = devState.running || (p.composePath ? runtimeMap[p.composePath]?.status === 'running' : false);
      const statusIcon = isRunning ? '🟢' : '⚪';
      const pName = p.name || path.basename(projDir || '');
      const launchMode = p.launchMode || (p.composePath ? 'docker' : 'local');
      menuItems.push({
        label: `${statusIcon} ${pName}`,
        submenu: [
          {
            label: isRunning ? '重启该项目' : '启动该项目',
            click: async () => {
              try {
                if (isRunning && launchMode === 'docker') {
                  await runLaunch(p.id, async () => {
                    const launchPlanSnap = composePlanSnapshot(p);
                    await ensureOrbRunning(store.getSettings().autoHealOrbStack);
                    await recoverComposePorts(launchPlanSnap);
                    const options = restartComposeOptions(p, launchPlanSnap);
                    await restartProject(p.composePath, options);
                    if (options.forceRecreate || Object.keys(options.extraEnv).length) await captureComposePorts(launchPlanSnap);
                    return { success: true, mode: launchMode };
                  });
                } else {
                  if (devState.running) await stopFromTray({ id: p.id });
                  await startFromTray({ id: p.id });
                }
                updateTrayMenu();
                if (mainWindow && !mainWindow.isDestroyed()) {
                  mainWindow.webContents.send('projects:refreshed');
                }
              } catch (err) {
                console.error('Tray start/restart error:', err);
              }
            }
          },
          {
            label: '停止该项目',
            enabled: isRunning,
            click: async () => {
              try {
                const result = await stopFromTray?.({ id: p.id });
                if (!result?.success) throw new Error(result?.error || '停止失败');
                updateTrayMenu();
                if (mainWindow && !mainWindow.isDestroyed()) {
                  mainWindow.webContents.send('projects:refreshed');
                }
              } catch (err) {
                console.error('Tray stop error:', err);
              }
            }
          },
          { type: 'separator' },
          {
            label: '在浏览器中打开',
            click: () => {
              const url = devState.detectedUrl || p.frontendUrl;
              if (isAllowedExternalUrl(url, 'web')) {
                shell.openExternal(url);
              }
            }
          },
          {
            label: '在编辑器中打开',
            click: () => {
              const settings = store.getSettings();
              if (projDir) openInEditor(projDir, settings.preferredEditor);
            }
          },
          {
            label: '在终端中打开',
            click: () => {
              const settings = store.getSettings();
              if (projDir) openInTerminal(projDir, settings.preferredTerminal);
            }
          }
        ]
      });
    });
  }

  menuItems.push(
    { type: 'separator' },
    {
      label: '⚡ 一键休眠全部容器与进程',
      click: async () => {
        try {
          const { failedCount } = await stopWorkspace();
          if (failedCount) dialog.showErrorBox('休眠未完成', `${failedCount} 个项目停止失败`);
          updateTrayMenu();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('projects:refreshed');
          }
        } catch (err) {
          console.error('Tray sleepAll error:', err);
        }
      }
    },
    {
      label: '🖥 显示主控制台',
      accelerator: store.getSettings().globalShortcut || 'CommandOrControl+Shift+O',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    {
      label: '退出 Open-Easy',
      accelerator: 'Command+Q',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  );

  trayContextMenu = Menu.buildFromTemplate(menuItems);
  if (process.platform !== 'darwin') {
    tray.setContextMenu(trayContextMenu);
  }
}

function setupTray() {
  try {
    const icon = createTrayIcon();
    tray = new Tray(icon);
    tray.setToolTip('Open-Easy 空间工作台');
    tray.on('click', () => {
      toggleMainWindow();
    });
    if (process.platform === 'darwin') {
      tray.on('right-click', () => {
        if (trayContextMenu) {
          tray.popUpContextMenu(trayContextMenu);
        }
      });
    }
    updateTrayMenu();
  } catch (err) {
    console.warn('Failed to setup tray:', err);
  }
}

let activeGlobalShortcut = '';
let boundsSaveTimer = null;

function registerAppGlobalShortcut(accelerator) {
  const target = String(accelerator || '').trim() || 'CommandOrControl+Shift+O';
  try {
    globalShortcut.unregisterAll();
    const ok = globalShortcut.register(target, () => {
      toggleMainWindow();
    });
    if (ok) {
      activeGlobalShortcut = target;
      return { ok: true, accelerator: target };
    }
    if (activeGlobalShortcut && activeGlobalShortcut !== target) {
      globalShortcut.register(activeGlobalShortcut, () => {
        toggleMainWindow();
      });
    }
    return { ok: false, error: `快捷键 "${target}" 已被系统或其他应用占用` };
  } catch (err) {
    if (activeGlobalShortcut) {
      try {
        globalShortcut.register(activeGlobalShortcut, () => toggleMainWindow());
      } catch {}
    }
    return { ok: false, error: err.message };
  }
}

function getValidatedWindowBounds() {
  const saved = store.getWindowBounds();
  if (!saved) return { width: 880, height: 620 };
  const result = {
    width: Math.max(780, saved.width || 880),
    height: Math.max(540, saved.height || 620)
  };
  if (typeof saved.x === 'number' && typeof saved.y === 'number') {
    const displays = screen.getAllDisplays();
    const visibleOnAnyDisplay = displays.some((d) => {
      const area = d.workArea;
      return (
        saved.x + 80 > area.x &&
        saved.x < area.x + area.width - 80 &&
        saved.y + 40 > area.y &&
        saved.y < area.y + area.height - 40
      );
    });
    if (visibleOnAnyDisplay) {
      result.x = saved.x;
      result.y = saved.y;
    }
  }
  return result;
}

function createWindow({ startHidden = false } = {}) {
  const bounds = getValidatedWindowBounds();
  const savedTheme = store.getSettings().themeMode || 'system';
  const isInitialDark =
    savedTheme === 'dark' || (savedTheme === 'system' && nativeTheme.shouldUseDarkColors);
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 780,
    minHeight: 540,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: isInitialDark ? '#121214' : '#f6f4ee',
    show: !startHidden,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  const scheduleBoundsSave = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        store.saveWindowBounds(mainWindow.getBounds());
      }
    }, 300);
  };
  mainWindow.on('resize', scheduleBoundsSave);
  mainWindow.on('move', scheduleBoundsSave);

  const allowedProdUrl = `file://${path.join(__dirname, '../dist/index.html')}`;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url, 'web')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    const isDevNav = process.env.VITE_DEV === 'true' && navigationUrl.startsWith('http://localhost:5173');
    const isProdNav = navigationUrl.startsWith(allowedProdUrl);
    if (!isDevNav && !isProdNav) {
      event.preventDefault();
    }
  });

  // Forward renderer console logs to main process terminal
  mainWindow.webContents.on('console-message', (_event, _level, message) => {
    console.log(`[Renderer] ${message}`);
  });

  // Support Cmd+R / Ctrl+R reload shortcut
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if ((input.meta || input.control) && input.key.toLowerCase() === 'r') {
      mainWindow.reload();
      event.preventDefault();
    }
  });

  // Hide window on close on macOS instead of terminating the app
  mainWindow.on('close', (event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      store.saveWindowBounds(mainWindow.getBounds());
    }
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  if (process.env.VITE_DEV === 'true') {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  if (!startHidden) {
    mainWindow.show();
    mainWindow.focus();
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow();
    }
  });

  app.whenReady().then(() => {
    protocol.handle(ICON_SCHEME, async (request) => {
      const resolved = resolveIconFile(store.iconsDir, request.url);
      if (!resolved || !fs.existsSync(resolved.filePath)) {
        return new Response('Not Found', { status: 404 });
      }
      try {
        const data = await fs.promises.readFile(resolved.filePath);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': resolved.mimeType,
            'Cache-Control': 'public, max-age=31536000, immutable'
          }
        });
      } catch {
        return new Response('Internal Error', { status: 500 });
      }
    });

    if (process.platform === 'darwin' && app.dock) {
      const iconPath = path.join(__dirname, '../build/icon.png');
      if (fs.existsSync(iconPath)) {
        try {
          app.dock.setIcon(iconPath);
        } catch {}
      }
    }
    const initSettings = store.getSettings();
    setupIpc();
    createWindow({ startHidden: Boolean(initSettings.startHidden) });
    setupTray();
    startDockerEventWatcher();
    registerAppGlobalShortcut(initSettings.globalShortcut || 'CommandOrControl+Shift+O');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  });
}

let quitCleanup;
let quitCleanupDone = false;
app.on('before-quit', (event) => {
  if (quitCleanupDone) return;
  event.preventDefault();
  if (quitCleanup) return;
  isQuitting = true;
  stopLogStream();
  stopDockerEventWatcher();
  quitCleanup = devProcessManager.stopAll().catch(() => {}).finally(() => {
    quitCleanupDone = true;
    app.quit();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function isDatabaseOnly(config, url) {
  return (!url || url === config.defaultUrl) && config.serviceNames.length > 0 &&
    config.serviceNames.every(name => config.databases.some(db => db.service === name));
}

function setupIpc() {
  const trustedIpcHandler = (handler) => async (event, ...args) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('IPC 调用来源无效');
    }
    const mainFrame = mainWindow.webContents.mainFrame;
    if (event.sender !== mainWindow.webContents || event.senderFrame !== mainFrame) {
      throw new Error('IPC 调用来源无效');
    }
    try {
      const frameUrl = new URL(event.senderFrame.url);
      const isTrustedDevFrame =
        process.env.VITE_DEV === 'true' &&
        frameUrl.protocol === 'http:' &&
        frameUrl.hostname === 'localhost' &&
        frameUrl.port === '5173' &&
        frameUrl.pathname === '/';
      const expectedFile = path.resolve(__dirname, '../dist/index.html');
      const isTrustedProdFrame =
        frameUrl.protocol === 'file:' &&
        path.resolve(fileURLToPath(frameUrl)) === expectedFile;
      if (!isTrustedDevFrame && !isTrustedProdFrame) {
        throw new Error('IPC 调用来源无效');
      }
    } catch {
      throw new Error('IPC 调用来源无效');
    }
    return handler(event, ...args);
  };

  ipcMain.handle('usage:list', trustedIpcHandler(() => store.data.usage || {}));
  ipcMain.handle('usage:clear', trustedIpcHandler(() => store.clearUsage()));
  ipcMain.handle('usage:open', trustedIpcHandler((_, id) => store.recordUse(id, 'open')));

  // OrbStack status & auto-healing
  ipcMain.handle('orb:checkStatus', trustedIpcHandler(async () => {
    return await checkOrbStatus();
  }));

  ipcMain.handle('orb:ensureRunning', trustedIpcHandler(async () => {
    return await ensureOrbRunning();
  }));

  // Query all deployed Compose projects directly from OrbStack
  ipcMain.handle('orb:getDeployedProjects', trustedIpcHandler(async () => {
    try {
      const deployed = await getOrbStackDeployedProjects(store.getSettings().autoHealOrbStack);
      return { success: true, projects: deployed };
    } catch (err) {
      return { success: false, error: err.message, projects: [] };
    }
  }));

  // Add project to workspace
  ipcMain.handle('projects:add', trustedIpcHandler(async (_, project) => {
    try {
      const added = store.addProject(trustedPortUpdates(project, {}, { add: true }));
      updateTrayMenu();
      return { success: true, project: added };
    } catch (err) {
      console.error('IPC projects:add error:', err);
      return { success: false, error: err.message };
    }
  }));

  // Track container states for abnormal exit detection and desktop notifications
  const lastKnownContainerStates = new Map();

  function trackAndNotifyCrashes(projectId, projectName, containers = []) {
    if (!Array.isArray(containers)) return;
    const settings = store.getSettings();
    if (settings.crashNotifications === false) return;

    for (const c of containers) {
      const key = `${projectName}:${c.name}`;
      const prev = lastKnownContainerStates.get(key);
      const currState = (c.state || '').toLowerCase();
      const currStatus = (c.status || '').toLowerCase();
      const isExited = currState === 'exited' || currStatus.includes('exited');

      if (prev && (prev === 'running' || prev.startsWith('up')) && isExited) {
        const match = currStatus.match(/exited\s*\(([1-9]\d*)\)/i);
        const isAbnormal = match || currStatus.includes('error') || currStatus.includes('failed');
        if (isAbnormal) {
          try {
            if (Notification.isSupported()) {
              const notification = new Notification({
                title: `⚠️ 容器异常退出: ${c.name}`,
                body: `项目 [${projectName}] 中的微服务容器 ${c.name} 异常终止 (${c.status || '退出码非0'})，点击立即查看日志。`
              });
              notification.on('click', () => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                  if (mainWindow.isMinimized()) mainWindow.restore();
                  mainWindow.show();
                  mainWindow.focus();
                  mainWindow.webContents.send('project:openLogs', {
                    projectId,
                    serviceName: c.service || c.name
                  });
                }
              });
              notification.show();
            }
          } catch (e) {
            console.error('Notification error:', e);
          }
        }
      }
      lastKnownContainerStates.set(key, currState || currStatus);
    }
  }

  // 进程存活与入口就绪分开记录。仅对启动探测超时的项目在后续刷新时重试。
  const pendingReady = new Map();
  const hybridServices = new Map();

  async function stopOwnedMiddleware(id, attempt) {
    const entry = hybridServices.get(id);
    if (!entry || (attempt && entry.project !== attempt.project)) return;
    const containers = attempt?.containers || entry.containers;
    await stopMiddlewareServices(entry.project, containers);
    if (hybridServices.get(id) !== entry) return;
    const stopped = new Set(containers.map(({ id, startedAt }) => `${id}:${startedAt}`));
    entry.containers = entry.containers.filter(({ id, startedAt }) => !stopped.has(`${id}:${startedAt}`));
    if (!entry.containers.length) hybridServices.delete(id);
  }

  function cancelBrowserLaunch(id) {
    browserLaunchGate.cancel(id);
    pendingReady.delete(id);
  }

  function invalidateProjectBrowser(project) {
    const canonical = dir => { try { return dir && fs.realpathSync(dir); } catch { return dir; } };
    const root = canonical(getProjectDir(project));
    const matches = other => (project.id && (other.id === project.id || other.linkedProjectId === project.id)) ||
      (project.linkedProjectId && other.id === project.linkedProjectId) || (root && canonical(getProjectDir(other)) === root);
    for (const other of store.getProjects().filter(matches)) cancelBrowserLaunch(other.id);
    for (const item of store.getPortfolioItems().filter(matches)) cancelBrowserLaunch(`portfolio:${item.id}`);
  }

  function waitingForReady(id, status) {
    const pending = pendingReady.get(id);
    if (!pending) return false;
    if (!browserLaunchGate.isCurrent(id, pending.launchToken)) {
      pendingReady.delete(id);
      return false;
    }
    if (status === 'stopped') {
      cancelBrowserLaunch(id);
      return false;
    }
    if (!pending.probing) {
      pending.probing = true;
      browserLaunchGate.openWhenReady(id, pending.launchToken, pending.url, pending.ready, pending.port).then(opened => {
        if (opened && pendingReady.get(id) === pending) pendingReady.delete(id);
      }).finally(() => { pending.probing = false; });
    }
    return true;
  }

  // Projects list with inspection & live status (Batch aggregated with cached Git info)
  ipcMain.handle('projects:list', trustedIpcHandler(async (_, options = {}) => {
    const forceGit = Boolean(options && options.forceGit);
    const stored = store.getProjects();
    const paths = stored.map((p) => p.composePath).filter(Boolean);
    if (options?.includePortfolio) paths.push(...portfolioPaths());
    const composePaths = [...new Set(paths)];
    const [runtimeMap, gitInfos] = await Promise.all([
      composePaths.length > 0 ? getBatchProjectsRuntimeStatus(composePaths) : Promise.resolve({}),
      Promise.all(
        stored.map((p) => {
          const gitTarget = p.composePath || getProjectDir(p);
          return gitTarget ? getProjectGitInfo(gitTarget, { force: forceGit }) : Promise.resolve({ branch: '', dirty: false });
        })
      )
    ]);

    const projects = await Promise.all(stored.map(async (p, idx) => {
      const projDir = getProjectDir(p);
      const projectType = p.projectType || (p.composePath ? 'compose' : (p.appPath ? 'app' : 'local'));
      const hasComposeFile = Boolean(p.composePath && fs.existsSync(p.composePath));
      const hasProjDir = Boolean(projDir && fs.existsSync(projDir));
      const hasAppFile = Boolean(p.appPath && fs.existsSync(p.appPath));
      const configMissing =
        projectType === 'app'
          ? !hasAppFile
          : (projectType === 'local' ? !hasProjDir : !hasComposeFile);

      const localInfo = hasProjDir ? detectLocalProject(projDir) : {
        projectDir: projDir,
        hasCompose: hasComposeFile,
        composePath: p.composePath || '',
        composeOverrides: [],
        hasDevConfig: false,
        devCommand: '',
        detectedScripts: [],
        tech: projectType === 'app' ? 'macOS App' : '',
        frontendPort: null,
        defaultUrl: ''
      };

      const inspected = hasComposeFile
        ? inspectProjectCompose(p)
        : {
            tech: localInfo.tech,
            frontendPort: localInfo.frontendPort,
            defaultUrl: localInfo.defaultUrl,
            hostPorts: [],
            serviceNames: [],
            parsedServices: [],
            databases: [],
            orbLocalUrl: '',
            orbProjectName: ''
          };

      const buildInfo = hasComposeFile ? detectComposeBuildInfo(p.composePath) : { hasBuild: false, hasWatch: false };
      const launchMode = p.launchMode || (p.composePath ? 'docker' : 'local');
      const devCommand = p.devCommand?.trim() || localInfo.devCommand;
      const devState = devProcessManager.getStatus(p.id);

      const runtime = p.composePath && runtimeMap[p.composePath]
        ? runtimeMap[p.composePath]
        : { status: 'stopped', healthStatus: '', containers: [] };
      const git = gitInfos[idx] || { branch: '', dirty: false };
      const stale = checkSourceStale(projDir, {
        gitDirty: git.dirty,
        lastBuiltAt: p.lastBuiltAt || 0,
        hasBuild: buildInfo.hasBuild
      });

      trackAndNotifyCrashes(p.id, p.name, runtime.containers);

      const effectiveStatus = devState.running
        ? (launching.has(p.id) ? 'starting' : 'running')
        : ((launchMode === 'docker' || launchMode === 'docker-watch') && runtime.status === 'running' ? 'running' : 'stopped');

      const ports = inspectProjectPorts({ ...p, devCommand, launchMode }, localInfo, hasComposeFile ? inspected : null);
      if (['docker', 'docker-watch'].includes(launchMode) && runtime.status === 'running' && composePortsNeedRestart(ports.composePlan, null)) {
        await recoverComposePorts(ports.composePlan);
      }
      const databaseOnly = ['docker', 'docker-watch'].includes(launchMode) && isDatabaseOnly(inspected, p.frontendUrl);
      const effectiveUrl = projectType === 'app' || databaseOnly ? '' : ports.frontendUrl;

      return {
        ...p,
        projectDir: projDir,
        projectType,
        launchMode,
        devCommand,
        composeOverride: p.composeOverride || '',
        composeOverrides: localInfo.composeOverrides || [],
        detectedScripts: localInfo.detectedScripts || [],
        hasCompose: hasComposeFile,
        hasBuild: buildInfo.hasBuild,
        hasWatch: buildInfo.hasWatch,
        sourceChanged: stale.sourceChanged,
        sourceChangedReason: stale.reason,
        devStatus: devState.status,
        devPid: devState.pid,
        detectedUrl: devState.detectedUrl,
        configMissing,
        tags: p.tags || [],
        scripts: p.scripts || [],
        tech: p.tech || inspected.tech || localInfo.tech,
        ...ports.projection,
        ...runtimePortFields(devState, runtime, ports),
        frontendUrl: effectiveUrl,
        orbLocalUrl: inspected.orbLocalUrl || '',
        orbProjectName: inspected.orbProjectName || '',
        services: inspected.serviceNames || [],
        databases: inspected.databases || [],
        containers: runtime.containers || [],
        status: effectiveStatus,
        waitingForReady: devState.readiness === 'probing' || waitingForReady(p.id, effectiveStatus),
        readiness: devState.readiness,
        readinessError: devState.readinessError,
        healthStatus: runtime.healthStatus || '',
        gitBranch: git.branch,
        gitDirty: git.dirty
      };
    }));
    return options?.includePortfolio ? { projects, portfolio: await portfolioList(runtimeMap) } : projects;
  }));

  function sendStartProgress(id, stage, message) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('project:progress', { id, projectId: id, stage, message });
    }
  }

  function pushProjectLogChunk(id, composePath, text) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('project:logStreamData', {
        id,
        projectId: id,
        composePath: composePath || '',
        text: String(text || '')
      });
    }
  }

  function localEndpoint(url) {
    try {
      const endpoint = new URL(url);
      if (!['http:', 'https:', 'tcp:'].includes(endpoint.protocol)) return null;
      if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) return null;
      if (endpoint.username || endpoint.password) return null;
      const port = Number(endpoint.port) || (endpoint.protocol === 'https:' ? 443 : 80);
      if (endpoint.protocol === 'tcp:' && !endpoint.port) return null;
      return { url: endpoint.href, host: endpoint.hostname, port, tcp: endpoint.protocol === 'tcp:' };
    } catch {
      return null;
    }
  }

  function localLaunchConfig(project, plan) {
    const hasExpectedPort = Object.values(plan.launchPorts).some(Boolean);
    // Keep discovery for fully ambiguous scripts; partial overrides use the
    // same frontend entry as the list projection, not whichever side is ready first.
    const port = hasExpectedPort ? plan.entryPort : null;
    const frontendEntryPort = plan.envPortOverride && plan.activeRoles.length > 1 ? port : null;
    const saved = localEndpoint(project.frontendUrl);
    const bindingUrl = port ? projectPortUrl(saved?.url || '', port) : '';
    const envProbeUrls = plan.envPortOverride && !frontendEntryPort
      ? plan.bindings.map(({ port }) => projectPortUrl(saved?.url || '', port)) : [];
    return { ...project, bindingUrl, frontendEntryPort, envProbeUrls, bindings: plan.bindings, configuredPorts: plan.configuredPorts, launchPorts: plan.launchPorts };
  }

  function browserEndpoint(saved, port, fallback = '') {
    return port ? projectPortUrl(saved, port) : saved || fallback;
  }

  function launchError(code, message, extra = {}) {
    return Object.assign(new Error(message), { code, ...extra });
  }

  function launchFailure(err) {
    return { success: false, error: err.message, code: err.code, conflict: err.conflict };
  }

  async function preflightLocalPort(id, { bindingUrl, envProbeUrls = [], healthCheckUrl, processMode, bindings = [], configuredPorts, launchPorts } = {}) {
    const bindingTarget = bindingUrl || envProbeUrls[0];
    if ((healthCheckUrl || processMode === 'background') && !localEndpoint(healthCheckUrl || bindingTarget)) {
      throw launchError('HEALTH_CONFIG_REQUIRED', '请配置本地健康检查地址');
    }
    const state = devProcessManager.getStatus(id);
    if (state.running && (state.watch || portsDiffer(state.configuredPorts, configuredPorts) || portsDiffer(state.launchPorts, launchPorts))) {
      throw launchError('PORT_RESTART_REQUIRED', '端口配置已变更，请重启项目后生效');
    }
    if (state.running && state.configuredPorts && state.readiness !== 'timed_out') return { owned: true, state };
    const seen = new Set();
    for (const { port, role } of bindings) {
      if (seen.has(port)) throw launchError('PORT_IN_USE', `启动命令的多个角色配置了相同端口 ${port}`, { conflict: { port, role } });
      seen.add(port);
      const endpoint = localEndpoint(projectPortUrl(bindingTarget, port));
      checkStart(id);
      const info = await checkPortConflict(port, endpoint?.host);
      checkStart(id);
      if (!info.occupied) continue;
      if (await devProcessManager.ownsListener(id, info.pids)) {
        if (state.readiness === 'timed_out') throw launchError('READY_TIMEOUT', '等待服务就绪超时');
        continue;
      }
      const openUrl = endpoint && !endpoint.tcp && await probeLocalReadiness(endpoint.url, 700) ? endpoint.url : '';
      throw launchError('PORT_IN_USE', `端口 ${port} 已被占用`, { conflict: { ...info, port, role, openUrl } });
    }
    if (state.running && state.readiness === 'timed_out') throw launchError('READY_TIMEOUT', '等待服务就绪超时');
  }

  async function waitForDevProcessReady({ id, cwd, command, composePath, fallbackUrl, config = {}, env, launchPorts, configuredPorts, watchOverride, onFailure, onToken, openReady }) {
    const configured = localEndpoint(config.healthCheckUrl || config.bindingUrl);
    const frontendEntry = config.frontendEntryPort ? localEndpoint(config.bindingUrl) : null;
    const background = config.processMode === 'background';
    const started = performance.now();
    let detectedUrl = '';
    let detectedPort = null;
    let handedOff = false;
    const { token } = await devProcessManager.start({
      id, cwd, command, env, launchPorts, configuredPorts, watch: watchOverride !== undefined,
      beforeSpawn: () => checkStart(id),
      onLog: (chunk) => pushProjectLogChunk(id, composePath, chunk),
      onUrlDetected: (detected) => {
        if (frontendEntry && detected.port !== frontendEntry.port) return;
        detectedUrl = detected.url;
        detectedPort = detected.port;
        sendStartProgress(id, 'health_probe', `已捕获服务入口 ${detected.url}`);
      },
      onExit: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('projects:refreshed');
      }
    });
    onToken?.(token);
    const current = () => !isQuitting && devProcessManager.isCurrent(id, token) && !canceledStarts.has(id);
    const result = (ready) => ({ ready, detectedUrl, detectedPort, durationMs: performance.now() - started });
    const publish = (readiness) => {
      if (!current()) return false;
      devProcessManager.setReadiness(id, token, readiness);
      if (handedOff && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('projects:refreshed');
      return true;
    };
    const timeout = Number(config.readyTimeoutMs);
    const deadline = started + (Number.isFinite(timeout) && timeout > 0 ? Math.max(1000, Math.min(timeout, 600000)) : 60000);
    const envTargets = (config.envProbeUrls || []).map(localEndpoint).filter(Boolean);
    const hasTarget = configured || envTargets.length || localEndpoint(fallbackUrl);
    let markStarted;
    const startedWithoutTarget = new Promise((resolve) => { markStarted = resolve; });
    let discovering = false;
    const monitor = async () => {
      publish('probing');
      while (current() && performance.now() < deadline) {
        const state = devProcessManager.getStatus(id);
        const exit = state.exit;
        if (exit && (!background || exit.code !== 0 || !state.running)) {
          const logs = devProcessManager.getLogs(id, 8);
          const pattern = /EADDRINUSE|address already in use|port is already allocated/i;
          const occupied = pattern.test(logs);
          const port = occupied && extractConflictPort(logs.split(/\r?\n/).filter(line => pattern.test(line)).join('\n'));
          throw launchError(occupied ? 'PORT_IN_USE' : 'PROCESS_EXITED', exit.error || (exit.signal
            ? `启动进程收到 ${exit.signal}` : `启动进程已退出（退出码 ${exit.code}）`), port ? { conflict: { port } } : {});
        }
        const observed = localEndpoint(detectedUrl);
        const targets = envTargets.length && !config.healthCheckUrl
          ? [...new Map([configured, observed, ...envTargets].filter(Boolean).map((target) => [target.url, target])).values()]
          : [configured || observed || localEndpoint(fallbackUrl)].filter(Boolean);
        if (!discovering && !targets.length && !hasTarget && !background && performance.now() - started >= 800) {
          discovering = true;
          publish(null);
          handedOff = true;
          markStarted(result(null));
        }
        if (discovering && targets.length && state.readiness !== 'probing') publish('probing');
        for (const target of targets) {
          if (!current() || performance.now() >= deadline || (background && exit?.code !== 0)) break;
          const budget = Math.max(1, Math.floor(Math.min(1000, deadline - performance.now())));
          const healthy = (url) => probeLocalReadiness(url, budget, {
            strict: Boolean(config.healthCheckUrl), tcp: target.tcp
          });
          let owned = false;
          if (watchOverride !== undefined) {
            const hosts = target.host === 'localhost' ? ['127.0.0.1', '[::1]'] : [target.host];
            for (const host of hosts) {
              if (!current() || performance.now() >= deadline) break;
              const url = new URL(target.url);
              url.hostname = host;
              if (await healthy(url.href) &&
                  await composePublishesEndpoint(composePath, watchOverride, { ...target, host }, env).catch(() => false)) {
                owned = true;
                break;
              }
            }
          } else if (await healthy(target.url)) {
            owned = await devProcessManager.ownsListener(id, (await checkPortConflict(target.port, target.host)).pids);
          }
          // An explicit backend health check is still required, but is not a
          // substitute for an owned frontend listener in a partial override.
          if (owned && frontendEntry && target.port !== frontendEntry.port) {
            owned = await devProcessManager.ownsListener(id, (await checkPortConflict(frontendEntry.port, frontendEntry.host)).pids);
          }
          const latest = devProcessManager.getStatus(id);
          if (performance.now() < deadline && owned && current() && latest.running && (background ? latest.exit?.code === 0 : !latest.exit)) {
            publish('ready');
            // A URL mentioned in logs may belong to a dependency.
            const latestObserved = localEndpoint(detectedUrl);
            if (latestObserved && (latestObserved.port !== target.port ||
                (envTargets.length && latestObserved.host !== target.host))) {
              detectedUrl = '';
              detectedPort = null;
            }
            if (envTargets.length && !config.healthCheckUrl && !detectedUrl && target.url !== configured?.url) {
              detectedUrl = target.url;
              detectedPort = target.port;
            }
            const url = config.frontendEntryPort || (fallbackUrl && !localEndpoint(fallbackUrl))
              ? fallbackUrl : detectedUrl || fallbackUrl;
            if (handedOff && current()) void openReady?.(url, true, target.port);
            return result(true);
          }
        }
        const remaining = deadline - performance.now();
        if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(400, remaining)));
      }
      publish(discovering && !detectedUrl ? null : 'timed_out');
      return result(discovering && !detectedUrl ? null : false);
    };
    let timer;
    const task = monitor().catch(async (err) => {
      if (current()) {
        await devProcessManager.stop(id).catch(() => {});
        if (handedOff && onFailure) {
          try {
            await onFailure();
          } catch (cleanupError) {
            err.message += `（中间件回滚失败：${cleanupError.message}）`;
          }
        }
        devProcessManager.setReadiness(id, token, 'failed', err.message);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('projects:refreshed');
      }
      if (!handedOff) throw err;
      sendStartProgress(id, 'error', err.message);
      return result(false);
    });
    try {
      return await Promise.race([task, startedWithoutTarget, new Promise((resolve) => {
        timer = setTimeout(() => {
          handedOff = true;
          resolve(result(false));
        }, 15000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  startFromTray = startLauncherProject;
  stopFromTray = stopLauncherProject;
  async function startLauncherProject(params) {
    return runLaunch(params.id, () => {
      cancelBrowserLaunch(params.id);
      return launchProject(params);
    });
  }

  async function launchProject({ id, composePath, targetUrl, build = false, launchMode: overrideMode } = {}, standalone = null) {
    let middlewareAttempt;
    try {
      const settings = store.getSettings();
      const storedProj = standalone || store.getProjects().find((item) => item.id === id);
      const effectiveComposePath = storedProj?.composePath ?? composePath ?? '';
      const projDir = getProjectDir(storedProj) || (effectiveComposePath ? path.dirname(effectiveComposePath) : '');
      const mode = overrideMode || storedProj?.launchMode || (effectiveComposePath ? 'docker' : 'local');
      const project = { ...storedProj, projectDir: projDir, composePath: effectiveComposePath, launchMode: mode };
      const localDetected = projDir ? detectLocalProject(projDir) : {};
      const devCommand = (project.devCommand || localDetected.devCommand || '').trim();
      const inspected = inspectProjectCompose(project);
      const ports = inspectProjectPorts({ ...project, devCommand }, localDetected, inspected);
      const { localPlan, composePlan } = ports;
      const composeOverride = composePlan.overrideFile;
      const localConfig = localLaunchConfig(project, localPlan);
      const docker = mode === 'docker' || mode === 'docker-watch';
      let orbRes = { autoStarted: false };
      let ready = false;
      let durationMs = 0;
      const savedUrl = project.frontendUrl || targetUrl;
      let resolvedOpenUrl = project.frontendUrl ? ports.frontendUrl : browserEndpoint(targetUrl, ports.port, ports.frontendUrl);
      if (!docker && localPlan.envPortOverride && !ports.port && localEndpoint(resolvedOpenUrl)) resolvedOpenUrl = '';
      const localOpenUrl = ({ ready, detectedUrl }) => {
        if (!resolvedOpenUrl) return localPlan.envPortOverride && !ready ? '' : detectedUrl || '';
        const expected = localEndpoint(resolvedOpenUrl);
        const observed = localEndpoint(detectedUrl);
        return ready && localConfig.envProbeUrls.length && !project.healthCheckUrl &&
          expected && observed && (expected.port !== observed.port || expected.host !== observed.host)
          ? detectedUrl : resolvedOpenUrl;
      };
      if (docker && inspected && isDatabaseOnly(inspected, savedUrl)) resolvedOpenUrl = '';
      const launchPlanSnap = docker ? freezePlan(composePlan) : null;
      const entryService = composePlan.roleServices?.[composePlan.effectivePorts.frontendPort ? 'frontend' : 'backend'];
      const deadline = Date.now() + Math.max(1000, Math.min(Number(project.readyTimeoutMs) || 60000, 600000));
      let devToken;
      const launchToken = settings.autoLaunchBrowser === false ? null : browserLaunchGate.begin(id, {
        deadline, compose: docker ? { ...(launchPlanSnap || composePlan), entryService } : null,
        isCurrent: () => !canceledStarts.has(id) && (devToken ? devProcessManager.isCurrent(id, devToken) && devProcessManager.getStatus(id).running : mode === 'docker')
      });
      const onToken = token => { devToken = token; };
      const expectedEntry = localEndpoint(resolvedOpenUrl);
      const expectedPort = observedPort => !docker && localConfig.envProbeUrls.length && !project.healthCheckUrl && observedPort
        ? observedPort : ports.port ?? expectedEntry?.port ?? observedPort;
      const openReady = (url, ready, observedPort) => launchToken && browserLaunchGate.openWhenReady(id, launchToken, url, ready, expectedPort(observedPort));

      if (storedProj?.projectType === 'app' || mode === 'app' || (storedProj?.appPath && !effectiveComposePath && !devCommand)) {
        const targetApp = (storedProj?.appPath || '').trim();
        if (!targetApp || !fs.existsSync(targetApp)) {
          throw new Error(`应用程序路径不存在: ${targetApp || '未配置'}`);
        }
        const errMsg = await shell.openPath(targetApp);
        if (errMsg) {
          throw new Error(errMsg);
        }
        return { success: true, launched: 'app' };
      }

      if (mode === 'local' || mode === 'hybrid') {
        if (!projDir || !fs.existsSync(projDir)) throw new Error('项目目录不存在');
        if (!devCommand) throw launchError('COMMAND_REQUIRED', '请先配置本地启动命令');
        const preflight = await preflightLocalPort(id, localConfig);
        if (preflight?.owned) {
          const current = preflight.state;
          return {
            success: true, mode,
            ready: current.readiness === 'probing' ? false : current.readiness === 'ready' ? true : null,
            detectedUrl: localConfig.frontendEntryPort ? resolvedOpenUrl : current.detectedUrl || resolvedOpenUrl
          };
        }
      }
      if (mode === 'local') {
        await stopComposeIfRunning(effectiveComposePath, composeOverride, composePlan.env).catch(() => {});
        checkStart(id);
        sendStartProgress(id, 'local_dev', `正在启动本地开发服务 (${devCommand})...`);
        const devRes = await waitForDevProcessReady({
          id,
          cwd: projDir,
          ...localPlan,
          composePath: effectiveComposePath,
          fallbackUrl: resolvedOpenUrl,
          config: localConfig, onToken, openReady
        });
        ready = devRes.ready;
        durationMs = devRes.durationMs;
        resolvedOpenUrl = localOpenUrl(devRes);
      } else if (mode === 'hybrid') {
        if (!effectiveComposePath || !fs.existsSync(effectiveComposePath)) {
          throw new Error('混合模式需要有效的 docker-compose.yml 来启动基础中间件');
        }
        sendStartProgress(id, 'orb_check', '检查 Docker 引擎...');
        orbRes = await ensureOrbRunning(settings.autoHealOrbStack);
        checkStart(id);
        sendStartProgress(id, 'compose_up', '正在启动 Docker 数据库/缓存中间件...');
        try {
          const { project, ownedContainers } = await startMiddlewareServices(effectiveComposePath, inspected?.parsedServices.filter((s) => s.role === 'middleware').map((s) => s.name), {
            overrideFile: composeOverride, trackStarted: true
          });
          if (ownedContainers.length) {
            const previous = hybridServices.get(id);
            const containers = new Map((previous?.project === project ? previous.containers : []).map((entry) => [entry.id, entry]));
            for (const entry of ownedContainers) containers.set(entry.id, entry);
            hybridServices.set(id, { project, containers: [...containers.values()] });
            middlewareAttempt = { project, containers: ownedContainers };
          }
          checkStart(id);
        } catch (mwErr) {
          if (!String(mwErr.message || '').includes('未检测到')) throw mwErr;
        }
        sendStartProgress(id, 'local_dev', `正在启动宿主机热更新服务 (${devCommand})...`);
        const devRes = await waitForDevProcessReady({
          id,
          cwd: projDir,
          ...localPlan,
          composePath: effectiveComposePath,
          fallbackUrl: resolvedOpenUrl,
          config: localConfig, onToken, openReady,
          onFailure: () => middlewareAttempt && stopOwnedMiddleware(id, middlewareAttempt)
        });
        ready = devRes.ready;
        durationMs = devRes.durationMs;
        resolvedOpenUrl = localOpenUrl(devRes);
      } else if (mode === 'docker-watch') {
        const current = devProcessManager.getStatus(id);
        if (current.running && current.watch) {
          if (portsDiffer(current.configuredPorts, composePlan.effectivePorts) ||
              composePortsNeedRestart(composePlan, composeLaunchPorts.get(composeSnapshotKey(composePlan)))) throw launchError('PORT_RESTART_REQUIRED', '端口配置已变更，请重启项目后生效');
          return { success: true, mode, ready: current.readiness === 'ready', detectedUrl: resolvedOpenUrl };
        }
        if (!effectiveComposePath || !fs.existsSync(effectiveComposePath)) {
          throw new Error('未找到 docker-compose.yml 配置文件');
        }
        sendStartProgress(id, 'orb_check', '检查 Docker 引擎...');
        orbRes = await ensureOrbRunning(settings.autoHealOrbStack);
        checkStart(id);
        const cmdStr = buildComposeWatchCommand(effectiveComposePath, composeOverride);
        sendStartProgress(id, 'compose_up', '正在以 Compose Watch 热同步模式启动...');
        const devRes = await waitForDevProcessReady({
          id,
          cwd: projDir,
          command: cmdStr,
          env: composePlan.env,
          launchPorts: composePlan.effectivePorts, configuredPorts: composePlan.effectivePorts,
          config: { healthCheckUrl: project.healthCheckUrl, bindingUrl: ports.port ? projectPortUrl('', ports.port) : '' },
          composePath: effectiveComposePath,
          fallbackUrl: resolvedOpenUrl,
          watchOverride: composeOverride, onToken, openReady
        });
        ready = devRes.ready;
        durationMs = devRes.durationMs;
        if (!resolvedOpenUrl && devRes.detectedUrl) resolvedOpenUrl = devRes.detectedUrl;
        if (ready) await captureComposePorts(launchPlanSnap);
      } else {
        if (!effectiveComposePath || !fs.existsSync(effectiveComposePath)) {
          throw new Error('未找到 docker-compose.yml 配置文件');
        }
        if (id) {
          await devProcessManager.stop(id);
        }
        sendStartProgress(id, 'orb_check', '检查 Docker 引擎...');
        orbRes = await ensureOrbRunning(settings.autoHealOrbStack);
        checkStart(id);
        if (build) {
          sendStartProgress(id, 'compose_up', '正在构建最新镜像并启动容器...');
          await rebuildProjectStream(effectiveComposePath, {
            overrideFile: composeOverride,
            extraEnv: composePlan.env,
            onLog: (chunk) => pushProjectLogChunk(id, effectiveComposePath, chunk)
          });
          if (id && !standalone) store.updateProject(id, { lastBuiltAt: Date.now() });
        } else {
          sendStartProgress(id, 'compose_up', '正在启动 Compose 微服务容器...');
          await startProject(effectiveComposePath, { overrideFile: composeOverride, extraEnv: composePlan.env });
        }
        await captureComposePorts(launchPlanSnap);
        const healthUrl = project.healthCheckUrl || (ports.port ? projectPortUrl(localEndpoint(resolvedOpenUrl)?.url || '', ports.port) : resolvedOpenUrl);
        if (healthUrl) sendStartProgress(id, 'health_probe', '正在探测服务端口就绪状态...');
        const health = healthUrl ? await waitForReady(healthUrl, 25000) : { ready: false, durationMs: 0 };
        ready = health.ready;
        durationMs = health.durationMs;
      }

      checkStart(id);
      const opened = await openReady(resolvedOpenUrl, ready, localEndpoint(resolvedOpenUrl)?.port);
      // A health endpoint can pass before the entry's container publication is
      // ready. Retry the same frozen endpoint, never the current list URL.
      if (mode === 'docker' && ready && launchToken && !opened && localEndpoint(resolvedOpenUrl) && expectedPort() === localEndpoint(resolvedOpenUrl).port) {
        pendingReady.set(id, { launchToken, url: resolvedOpenUrl, ready, port: expectedPort(), probing: false });
      }
      sendStartProgress(id, 'done', ready ? '服务已就绪' : '服务已启动');
      updateTrayMenu();

      return {
        success: true,
        ready,
        durationMs,
        mode,
        detectedUrl: resolvedOpenUrl,
        autoHealed: orbRes.autoStarted
      };
    } catch (err) {
      if (middlewareAttempt) {
        try {
          await stopOwnedMiddleware(id, middlewareAttempt);
        } catch (cleanupError) {
          err.message += `（中间件回滚失败：${cleanupError.message}）`;
        }
      }
      sendStartProgress(id, 'error', err.message);
      return launchFailure(err);
    }
  }

  async function stopLauncherProject({ id, composePath } = {}) {
    if (launching.has(id)) canceledStarts.add(id);
    cancelBrowserLaunch(id);
    try {
      const storedProj = id ? store.getProjects().find((item) => item.id === id) : null;
      const effectiveComposePath = composePath || storedProj?.composePath || '';
      if (id) {
        await devProcessManager.stop(id);
      }
      if (hybridServices.has(id) || storedProj?.launchMode === 'hybrid') {
        await stopOwnedMiddleware(id);
      } else {
        const { overrideFile, extraEnv } = composeOptions(composeConfigFor(effectiveComposePath, id));
        await stopComposeIfRunning(effectiveComposePath, overrideFile, extraEnv);
      }
      updateTrayMenu();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // Start project with auto-healing, Local Dev / Hybrid / Watch support, live progress & streaming build
  ipcMain.handle('project:start', trustedIpcHandler(async (_, params = {}) => {
    return await startLauncherProject(params);
  }));

  ipcMain.handle('project:stop', trustedIpcHandler(async (_, params = {}) => {
    return await stopLauncherProject(params);
  }));

  ipcMain.handle('project:restart', trustedIpcHandler(async (_, { id, composePath } = {}) => {
    try {
      const project = composeConfigFor(composePath, id);
      invalidateProjectBrowser(project);
      const effectiveComposePath = project.composePath;
      const { overrideFile, extraEnv } = composeOptions(project);
      const mode = project.launchMode || (effectiveComposePath ? 'docker' : 'local');
      const devWasRunning = Boolean(id && devProcessManager.getStatus(id).running);
      if (devWasRunning) {
        await devProcessManager.stop(id);
      }
      if (mode === 'docker' && !devWasRunning && effectiveComposePath && fs.existsSync(effectiveComposePath)) {
        const runtimeMap = await getBatchProjectsRuntimeStatus([effectiveComposePath]);
        if (runtimeMap[effectiveComposePath]?.status === 'running') {
          return runLaunch(id, async () => {
            const launchPlanSnap = composePlanSnapshot(project);
            await recoverComposePorts(launchPlanSnap);
            const options = restartComposeOptions(project, launchPlanSnap);
            await restartProject(effectiveComposePath, options);
            if (options.forceRecreate || Object.keys(options.extraEnv).length) await captureComposePorts(launchPlanSnap);
            updateTrayMenu();
            return { success: true, mode };
          });
        }
      }
      await stopComposeIfRunning(effectiveComposePath, overrideFile, extraEnv).catch(() => {});
      updateTrayMenu();
      return { success: true, stoppedForRestart: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:rebuild', trustedIpcHandler(async (_, params = {}) => {
    const id = typeof params === 'object' ? params?.id : undefined;
    const storedProj = id ? store.getProjects().find((item) => item.id === id) : null;
    const composePath = storedProj?.composePath ?? (typeof params === 'string' ? params : params?.composePath);
    const overrideFile = (typeof params === 'object' && params?.overrideFile) || storedProj?.composeOverride || '';
    try {
      await ensureOrbRunning(store.getSettings().autoHealOrbStack);
      const project = composeConfigFor(composePath, id);
      if (overrideFile) project.composeOverride = overrideFile;
      const launchPlanSnap = composePlanSnapshot(project);
      cancelBrowserLaunch(id);
      await rebuildProjectStream(composePath, {
        overrideFile: launchPlanSnap.overrideFile, extraEnv: launchPlanSnap.env,
        onLog: (chunk) => pushProjectLogChunk(id || '', composePath, chunk)
      });
      await captureComposePorts(launchPlanSnap);
      if (id) {
        store.updateProject(id, { lastBuiltAt: Date.now() });
      }
      updateTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('projects:refreshed');
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:pull', trustedIpcHandler(async (_, { composePath }) => {
    try {
      await pullProject(composePath);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:resetVolumes', trustedIpcHandler(async (_, { composePath }) => {
    try {
      const project = composeConfigFor(composePath);
      const launchPlanSnap = composePlanSnapshot(project);
      cancelBrowserLaunch(project.id);
      await resetProjectVolumes(composePath, { overrideFile: launchPlanSnap.overrideFile, extraEnv: launchPlanSnap.env });
      await captureComposePorts(launchPlanSnap);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:ping', trustedIpcHandler(async (_, targetUrl) => {
    return await pingRoute(targetUrl);
  }));

  ipcMain.handle('workspace:export', trustedIpcHandler(async () => {
    try {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: '导出 Open-Easy 工作台配置',
        defaultPath: 'open-easy-workspace.json',
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
      });
      if (canceled || !filePath) return { canceled: true };
      const content = store.exportConfig();
      fs.writeFileSync(filePath, content, 'utf8');
      return { success: true, filePath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('workspace:import', trustedIpcHandler(async () => {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: '导入 Open-Easy 工作台配置',
        properties: ['openFile'],
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
      });
      if (canceled || filePaths.length === 0) return { canceled: true };
      const content = fs.readFileSync(filePaths[0], 'utf8');
      const res = store.importConfig(content, (item) => trustedPortUpdates(item, {}, { add: true }));
      return { success: true, count: res.count, portfolioCount: res.portfolioCount || 0 };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('window:setTheme', trustedIpcHandler(async (_, theme) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(theme === 'dark' ? '#121214' : '#f6f4ee');
    }
    return { success: true };
  }));

  ipcMain.handle('project:logs', trustedIpcHandler(async (_, { composePath, tail, serviceName, projectId } = {}) => {
    const storedProj = projectId ? store.getProjects().find((item) => item.id === projectId) : null;
    const mode = storedProj?.launchMode || (composePath ? 'docker' : 'local');
    const useDevLogs =
      mode === 'local' ||
      mode === 'docker-watch' ||
      (mode === 'hybrid' && !serviceName) ||
      !composePath;
    if (useDevLogs && projectId) {
      const logs = devProcessManager.getLogs(projectId, tail || 200);
      const devStatus = devProcessManager.getStatus(projectId);
      if (!devStatus.running && !logs && composePath && fs.existsSync(composePath)) {
        const runtimeMap = await getBatchProjectsRuntimeStatus([composePath]);
        if (runtimeMap[composePath]?.status === 'running') {
          return await getProjectLogs(composePath, tail, serviceName);
        }
      }
      return {
        success: true,
        logs: logs || '暂无本地进程输出日志（请点击启动或重新构建）'
      };
    }
    return await getProjectLogs(composePath, tail, serviceName);
  }));

  ipcMain.handle('project:getEnv', trustedIpcHandler(async (_, params) => {
    const composePath = typeof params === 'string' ? params : params?.composePath;
    const fileName = typeof params === 'object' ? params?.fileName : undefined;
    return await getProjectEnv(composePath, fileName);
  }));

  ipcMain.handle('project:saveEnv', trustedIpcHandler(async (_, { composePath, content, fileName }) => {
    try {
      invalidateProjectBrowser(composeConfigFor(composePath));
      return await saveProjectEnv(composePath, content, fileName);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('database:openClient', trustedIpcHandler(async (_, uri) => {
    try {
      if (!isAllowedExternalUrl(uri, 'db')) {
        return { success: false, error: '不支持的数据库连接协议' };
      }
      await shell.openExternal(uri);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  function backupProject(composePath) {
    const project = store.getProjects().find((p) => p.composePath === composePath);
    if (!composePath || !project) throw new Error('找不到对应的 Compose 项目');
    return project;
  }

  ipcMain.handle('db:dump', trustedIpcHandler(async (_, { composePath, serviceName, dbType, dbConfig }) => {
    try {
      const project = backupProject(composePath);
      const res = await dumpDatabase(composePath, serviceName, dbType, dbConfig, project.id);
      shell.showItemInFolder(res.filePath);
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  function isBackupFileAllowed(filePath) {
    if (!filePath || typeof filePath !== 'string' || !fs.existsSync(filePath)) return false;
    const resolved = path.resolve(filePath);
    return resolved.startsWith(path.resolve(getDumpDir()) + path.sep) &&
      resolved.toLowerCase().endsWith('.sql') && fs.lstatSync(resolved).isFile();
  }

  ipcMain.handle('db:listBackups', trustedIpcHandler(async (_, { composePath, serviceName }) => {
    try {
      const project = backupProject(composePath);
      const backups = listDatabaseBackups(serviceName, backupDirectory(project.id, serviceName));
      const legacy = listDatabaseBackups(serviceName).map((bk) => ({ ...bk, legacy: true }));
      return { success: true, backups: [...backups, ...legacy] };
    } catch (err) {
      return { success: false, backups: [], error: err.message };
    }
  }));

  async function restoreSql({ composePath, serviceName, dbType, dbConfig }, filePath, fromHistory) {
    const project = backupProject(composePath);
    const dir = path.dirname(path.resolve(filePath));
    const legacy = dir === getDumpDir();
    if (fromHistory) {
      if (!isBackupFileAllowed(filePath) || (!legacy && dir !== backupDirectory(project.id, serviceName)) ||
          !listDatabaseBackups(serviceName, dir).some((bk) => bk.filePath === filePath)) {
        throw new Error('该备份不属于当前项目或服务，或文件已失效');
      }
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || !stat.size) throw new Error('请选择非空 SQL 文件');
    const db = dbConfig?.db || dbConfig?.database || (/^postgres/i.test(dbType) ? 'postgres' : '由脚本指定');
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['取消', '确认恢复'],
      defaultId: 0,
      cancelId: 0,
      message: '恢复可能覆盖现有数据，是否继续？',
      detail: [
        `项目：${project.name}（${composePath}）`,
        `服务：${serviceName}　数据库：${db}`,
        `文件：${filePath}`,
        `修改时间：${stat.mtime.toLocaleString()}`,
        legacy ? '旧版备份无法确认项目归属，请核对来源。' : ''
      ].filter(Boolean).join('\n')
    });
    if (response !== 1) return { canceled: true };
    const runtime = await getProjectRuntimeStatus(composePath);
    const container = runtime.containers?.find((c) => c.service === serviceName);
    if (!isContainerRunning(container)) {
      await startService(composePath, serviceName, store.getSettings().autoHealOrbStack);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    return restoreDatabase(composePath, serviceName, dbType, dbConfig, filePath);
  }

  ipcMain.handle('db:restore', trustedIpcHandler(async (_, params) => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择要导入的 SQL 脚本文件',
        properties: ['openFile'],
        filters: [{ name: 'SQL 文件 (*.sql)', extensions: ['sql'] }]
      });
      if (result.canceled || !result.filePaths.length) return { canceled: true };
      return await restoreSql(params, result.filePaths[0], false);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('db:restoreFile', trustedIpcHandler(async (_, params) => {
    try {
      return await restoreSql(params, params.filePath, true);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('db:revealBackup', trustedIpcHandler(async (_, filePath) => {
    if (!isBackupFileAllowed(filePath)) {
      return { success: false, error: '备份文件不存在或路径受限' };
    }
    shell.showItemInFolder(path.resolve(filePath));
    return { success: true };
  }));

  ipcMain.handle('project:stats', trustedIpcHandler(async (_, composePath) => {
    return await getProjectResourceUsage(composePath);
  }));

  ipcMain.handle('terminal:execContainer', trustedIpcHandler(async (_, containerName) => {
    const settings = store.getSettings();
    const prefTerminal = settings.preferredTerminal || 'terminal';
    const prefShell = settings.preferredShell || 'sh';
    return await execInTerminal(containerName, prefShell, prefTerminal);
  }));

  // Direct Interactive Database Shell CLI (psql, mysql, redis-cli, mongosh)
  ipcMain.handle('terminal:execDbShell', trustedIpcHandler(async (_, { composePath, serviceName, containerName, dbInfo }) => {
    try {
      const settings = store.getSettings();
      const prefTerminal = settings.preferredTerminal || 'terminal';
      let targetContainer = containerName || serviceName;

      // Auto-wake if composePath is provided and container is not running
      if (composePath && serviceName) {
        const runtime = await getProjectRuntimeStatus(composePath);
        const container = runtime.containers?.find(
          (c) => c.service === serviceName || c.name?.includes(serviceName)
        );
        const isUp = isContainerRunning(container);

        if (!isUp) {
          await startService(composePath, serviceName, store.getSettings().autoHealOrbStack);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        const updatedRuntime = await getProjectRuntimeStatus(composePath);
        const updatedContainer = updatedRuntime.containers?.find(
          (c) => c.service === serviceName || c.name?.includes(serviceName)
        );
        if (updatedContainer?.name) {
          targetContainer = updatedContainer.name;
        }
      }

      return await execDbShellInTerminal(targetContainer, dbInfo, prefTerminal);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));


  ipcMain.handle('project:updateConfig', trustedIpcHandler(async (_, { id, updates }) => {
    try {
      const result = await updateProjectPortConfig({
        load: () => store.getProjects().find(p => p.id === id), updates,
        save: (fields, token) => store.updateProject(id, fields, token), onPortChange: invalidateProjectBrowser
      });
      if (!result) return null;
      const { value, projection, ...diagnostics } = result;
      return result.success ? { ...value, ...projection, ...diagnostics } : diagnostics;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  // Pick custom icon image from disk and convert to Base64 Data URL
  ipcMain.handle('project:pickIcon', trustedIpcHandler(async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: '选择自定义项目图标图片',
        properties: ['openFile'],
        filters: [
          { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp', 'gif', 'ico', 'bmp', 'avif'] },
          { name: '所有文件 (*.*)', extensions: ['*'] }
        ]
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }

      const filePath = result.filePaths[0];
      const ext = path.extname(filePath).toLowerCase();
      let mime = 'image/png';
      if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
      else if (ext === '.svg') mime = 'image/svg+xml';
      else if (ext === '.webp') mime = 'image/webp';
      else if (ext === '.gif') mime = 'image/gif';
      else if (ext === '.ico') mime = 'image/x-icon';
      else if (ext === '.bmp') mime = 'image/bmp';
      else if (ext === '.avif') mime = 'image/avif';

      const fileBuffer = fs.readFileSync(filePath);
      // Cap at 20MB for initial read; renderer compresses to ~50KB
      if (fileBuffer.length > 20 * 1024 * 1024) {
        return { error: '所选图片大小超过 20MB，请选择较小的图片' };
      }

      const base64 = fileBuffer.toString('base64');
      const dataUrl = `data:${mime};base64,${base64}`;

      return {
        canceled: false,
        dataUrl,
        filePath,
        fileName: path.basename(filePath),
        fileSize: fileBuffer.length
      };
    } catch (err) {
      return { error: err.message };
    }
  }));

  // Project Import Path Helper for both Dialog and Drag-and-Drop (Compose + Local Dev Projects)
  async function importPathHelper(chosenPath) {
    if (!chosenPath || typeof chosenPath !== 'string') {
      return { error: '无效的文件或文件夹路径' };
    }

    try {
      if (!fs.existsSync(chosenPath)) {
        return { error: '指定的文件或目录不存在' };
      }

      const detected = detectLocalProject(chosenPath);
      if (!detected.projectDir || !fs.existsSync(detected.projectDir)) {
        return { error: '无法识别所选项目目录' };
      }

      const folderName = path.basename(detected.projectDir);
      const id = folderName.toLowerCase().replace(/[^a-z0-9_-]/g, '_') + '_' + Date.now().toString(36);

      if (detected.hasCompose && detected.composePath) {
        const inspected = inspectProjectCompose({ ...detected, composeOverride: detected.composeOverrides[0] });
        const tech = inspected.tech && inspected.tech !== 'Docker' ? inspected.tech : detected.tech;
        const newProject = {
          id,
          name: inspected.orbProjectName || folderName,
          projectDir: detected.projectDir,
          projectType: 'compose',
          launchMode: 'docker',
          composePath: detected.composePath,
          composeOverride: detected.composeOverrides[0] || '',
          devCommand: detected.devCommand || '',
          tech: tech || 'Docker',
          frontendUrl: inspected.defaultUrl,
          description: detected.devCommand ? `支持 Docker 与本地 Dev (${detected.devCommand})` : `Docker Compose 项目 (${tech || 'Docker'})`,
          tags: [],
          pinned: false
        };
        const saved = store.addProject(trustedPortUpdates(newProject, {}, { add: true }));
        updateTrayMenu();
        return { success: true, project: saved };
      }

      if (fs.statSync(chosenPath).isFile() && path.basename(chosenPath) !== 'package.json') {
        return { error: '请拖入项目目录、package.json 或 docker-compose.yml 文件' };
      }

      const newProject = {
        id,
        name: folderName,
        projectDir: detected.projectDir,
        projectType: 'local',
        launchMode: 'local',
        composePath: '',
        devCommand: detected.devCommand || '',
        tech: detected.tech,
        frontendPort: detected.frontendPort,
        frontendUrl: detected.defaultUrl,
        description: detected.devCommand ? `本地命令: ${detected.devCommand}` : '本地开发项目',
        tags: [],
        pinned: false
      };

      const saved = store.addProject(trustedPortUpdates(newProject, {}, { add: true }));
      updateTrayMenu();
      return { success: true, project: saved };
    } catch (err) {
      return { error: err.message };
    }
  }

  // Native File Dialog Import Project
  ipcMain.handle('projects:import', trustedIpcHandler(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地项目目录或 Compose 文件',
      properties: ['openDirectory', 'openFile'],
      filters: [
        { name: '项目配置 (Compose / package.json)', extensions: ['yml', 'yaml', 'json'] }
      ]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    return await importPathHelper(result.filePaths[0]);
  }));

  // Direct Path Drag & Drop Import
  ipcMain.handle('projects:importPath', trustedIpcHandler(async (_, inputPath) => {
    return await importPathHelper(inputPath);
  }));

  // Remove Project from Workspace
  ipcMain.handle('project:remove', trustedIpcHandler(async (_, id) => {
    if (launching.has(id)) canceledStarts.add(id);
    cancelBrowserLaunch(id);
    await devProcessManager.stop(id).catch(() => {});
    store.removeProject(id);
    updateTrayMenu();
    return { success: true };
  }));

  ipcMain.handle('projects:reorder', trustedIpcHandler(async (_, orderedIds) => {
    store.reorderProjects(orderedIds);
    updateTrayMenu();
    return { success: true };
  }));

  ipcMain.handle('project:relocate', trustedIpcHandler(async (_, id) => {
    try {
      const standalone = id.startsWith('portfolio:');
      const existing = standalone ? store.getPortfolioItems().find(item => 'portfolio:' + item.id === id)
        : store.getProjects().find(item => item.id === id);
      if (!existing) return { success: false, error: '未找到项目' };
      const authority = standalone ? store.getProjects().find((p) => p.id === existing.linkedProjectId) || existing : existing;
      const update = (changes) => {
        const trusted = trustedPortUpdates(changes, authority);
        invalidateProjectBrowser(authority);
        return standalone ? store.updatePortfolioItem(existing.id, trusted) : store.updateProject(id, trusted);
      };
      if (existing.appPath) {
        const chosen = await dialog.showOpenDialog(mainWindow, {
          title: '重新选择应用程序', properties: ['openFile'], filters: [{ name: '应用程序', extensions: ['app'] }]
        });
        if (chosen.canceled) return { canceled: true };
        const appPath = chosen.filePaths[0];
        return { success: true, project: update({ appPath, projectDir: path.dirname(appPath) }) };
      }
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '重新定位项目目录或 docker-compose.yml',
        properties: ['openDirectory', 'openFile'],
        filters: [{ name: '项目配置', extensions: ['yml', 'yaml', 'json'] }]
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const detected = detectLocalProject(result.filePaths[0]);
      if (!detected.projectDir || !fs.existsSync(detected.projectDir)) {
        return { success: false, error: '所选目录不存在' };
      }
      if (authority.projectType !== 'local' && !detected.hasCompose && authority.composePath) {
        return { success: false, error: '所选目录下未找到 docker-compose.yml 文件' };
      }
      const updates = {
        projectDir: detected.projectDir,
        ...(detected.hasCompose ? { composePath: detected.composePath,
          composeOverride: detected.composeOverrides.includes(authority.composeOverride) ? authority.composeOverride : detected.composeOverrides[0] || '' } : {})
      };
      const updated = update(updates);
      updateTrayMenu();
      return { success: true, project: updated, composePath: updated?.composePath || '' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:getComposeContent', trustedIpcHandler(async (_, composePath) => {
    return await getComposeContent(composePath);
  }));

  ipcMain.handle('project:openComposeFile', trustedIpcHandler(async (_, composePath) => {
    try {
      const prefEditor = store.getSettings().preferredEditor || 'code';
      return await openFileInEditor(composePath, prefEditor);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:runScript', trustedIpcHandler(async (_, params) => {
    try {
      const prefTerminal = store.getSettings().preferredTerminal || 'terminal';
      return await runScriptInTerminal({ ...params, terminal: prefTerminal });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  // Sleep all running containers and local dev processes
  ipcMain.handle('projects:sleepAll', trustedIpcHandler(async () => {
    const result = await stopWorkspace();
    updateTrayMenu();
    return result;
  }));

  // System stats, disk usage & prune
  ipcMain.handle('system:stats', trustedIpcHandler(async () => {
    return await getStats();
  }));

  ipcMain.handle('system:prune', trustedIpcHandler(async () => {
    return await pruneSystem();
  }));

  ipcMain.handle('system:diskUsage', trustedIpcHandler(async () => {
    return await getDockerDiskUsage();
  }));

  ipcMain.handle('system:pruneSelected', trustedIpcHandler(async (_, options) => {
    try {
      return await pruneDockerResources(options);
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('system:detectTools', trustedIpcHandler(async () => {
    return detectInstalledTools();
  }));

  // Browser & native launchers
  ipcMain.handle('browser:openUrl', trustedIpcHandler(async (_, url) => {
    if (!isAllowedExternalUrl(url, 'web')) {
      return { success: false, error: '不支持的 URL 协议，仅允许 http/https' };
    }
    await shell.openExternal(url);
    return { success: true };
  }));

  ipcMain.handle('ide:open', trustedIpcHandler(async (_, { projectPath, editor }) => {
    const projectDir = resolveDirectoryPath(projectPath);
    const prefEditor = editor || store.getSettings().preferredEditor || 'code';
    return await openInEditor(projectDir, prefEditor);
  }));

  ipcMain.handle('terminal:open', trustedIpcHandler(async (_, { projectPath, terminal } = {}) => {
    const targetPath = typeof projectPath === 'string' ? projectPath : '';
    const projectDir = resolveDirectoryPath(targetPath);
    const prefTerminal = terminal || store.getSettings().preferredTerminal || 'terminal';
    return await openInTerminal(projectDir, prefTerminal);
  }));

  ipcMain.handle('finder:show', trustedIpcHandler(async (_, projectPath) => {
    const trimmed = typeof projectPath === 'string' ? projectPath.trim() : '';
    const normalized = trimmed.replace(/\/+$/, '');
    const target = normalized.toLowerCase().endsWith('.app') ? normalized : resolveDirectoryPath(trimmed);
    return await showInFinder(target);
  }));

  // Microservice Individual Controls
  ipcMain.handle('service:start', trustedIpcHandler(async (_, { composePath, serviceName }) => {
    try {
      const project = composeConfigFor(composePath);
      const launchPlanSnap = composePlanSnapshot(project);
      invalidateProjectBrowser(project);
      const res = await startService(composePath, serviceName, store.getSettings().autoHealOrbStack,
        { overrideFile: launchPlanSnap.overrideFile, extraEnv: launchPlanSnap.env });
      await captureComposePorts(launchPlanSnap, res.service);
      updateTrayMenu();
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('service:stop', trustedIpcHandler(async (_, { composePath, serviceName }) => {
    try {
      const project = composeConfigFor(composePath);
      invalidateProjectBrowser(project);
      const res = await stopService(composePath, serviceName, composeOptions(project));
      updateTrayMenu();
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('service:restart', trustedIpcHandler(async (_, { composePath, serviceName }) => {
    try {
      const project = composeConfigFor(composePath);
      const launchPlanSnap = composePlanSnapshot(project);
      invalidateProjectBrowser(project);
      await recoverComposePorts(launchPlanSnap);
      const options = restartComposeOptions(project, launchPlanSnap, serviceName);
      const res = await restartService(composePath, serviceName, store.getSettings().autoHealOrbStack, options);
      if (options.forceRecreate || Object.keys(options.extraEnv).length) await captureComposePorts(launchPlanSnap, res.service);
      updateTrayMenu();
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('service:startMiddleware', trustedIpcHandler(async (_, { composePath, middlewareNames }) => {
    try {
      await ensureOrbRunning(store.getSettings().autoHealOrbStack);
      const res = await startMiddlewareServices(composePath, middlewareNames);
      updateTrayMenu();
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  // Streaming Real-time Logs via IPC
  ipcMain.handle('project:startLogStream', trustedIpcHandler(async (_, { composePath, tail = 120, serviceName = '', projectId = '' } = {}) => {
    if (composePath) stopLogStream(composePath);

    const storedProj = projectId ? store.getProjects().find((item) => item.id === projectId) : null;
    const mode = storedProj?.launchMode || (composePath ? 'docker' : 'local');
    const useDevLogs =
      mode === 'local' ||
      mode === 'docker-watch' ||
      (mode === 'hybrid' && !serviceName) ||
      !composePath;

    if (useDevLogs && projectId) {
      const existingLogs = devProcessManager.getLogs(projectId, tail);
      if (existingLogs) {
        pushProjectLogChunk(projectId, composePath, existingLogs + '\n');
        return { success: true, streamingDev: true };
      }
      const devStatus = devProcessManager.getStatus(projectId);
      if (!devStatus.running && composePath && fs.existsSync(composePath)) {
        const runtimeMap = await getBatchProjectsRuntimeStatus([composePath]);
        if (runtimeMap[composePath]?.status === 'running') {
          // Cross-mode fallback: stream running container logs until local dev takes over
        } else {
          return { success: true, streamingDev: true };
        }
      } else {
        return { success: true, streamingDev: true };
      }
    }

    if (!composePath || !fs.existsSync(composePath)) {
      return { success: false, error: '未找到 docker-compose.yml 配置文件' };
    }

    const dir = path.dirname(composePath);
    const safeTail = Math.max(1, Math.min(5000, parseInt(tail, 10) || 120));
    const args = ['compose', '-f', composePath, 'logs', '-f', '--tail', String(safeTail)];
    const cleanSvc = (serviceName || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
    if (cleanSvc) {
      args.push(cleanSvc);
    }

    try {
      const child = spawn('docker', args, {
        cwd: dir,
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`
        }
      });

      activeLogStreams.set(composePath, child);

      child.stdout.on('data', (chunk) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('project:logStreamData', {
            composePath,
            text: chunk.toString()
          });
        }
      });

      child.stderr.on('data', (chunk) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('project:logStreamData', {
            composePath,
            text: chunk.toString()
          });
        }
      });

      child.on('close', () => {
        if (activeLogStreams.get(composePath) === child) {
          activeLogStreams.delete(composePath);
        }
      });

      child.on('error', (err) => {
        console.error('Log stream error:', err);
        if (activeLogStreams.get(composePath) === child) {
          activeLogStreams.delete(composePath);
        }
      });

      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('project:stopLogStream', trustedIpcHandler(async (_, { composePath } = {}) => {
    if (composePath) {
      stopLogStream(composePath);
    }
    return { success: true };
  }));

  // Settings & Preferences
  ipcMain.handle('settings:get', trustedIpcHandler(async () => {
    return store.getSettings();
  }));

  ipcMain.handle('settings:update', trustedIpcHandler(async (_, updates) => {
    const prev = store.getSettings();
    const nextUpdates = { ...(updates || {}) };
    let shortcutWarning = '';

    if (nextUpdates.globalShortcut && nextUpdates.globalShortcut !== prev.globalShortcut) {
      const regRes = registerAppGlobalShortcut(nextUpdates.globalShortcut);
      if (!regRes.ok) {
        shortcutWarning = regRes.error || '注册全局快捷键失败';
        nextUpdates.globalShortcut = prev.globalShortcut;
      }
      updateTrayMenu();
    }

    let saved;
    try {
      saved = store.updateSettings(nextUpdates);
    } catch (err) {
      if (nextUpdates.globalShortcut && nextUpdates.globalShortcut !== prev.globalShortcut) registerAppGlobalShortcut(prev.globalShortcut);
      throw err;
    }
    if (typeof nextUpdates.openAtLogin === 'boolean' && nextUpdates.openAtLogin !== prev.openAtLogin) {
      try {
        app.setLoginItemSettings({ openAtLogin: nextUpdates.openAtLogin });
      } catch (err) {
        console.warn('Failed to update login item settings:', err);
      }
    }

    return shortcutWarning ? { ...saved, shortcutWarning } : saved;
  }));

  ipcMain.handle('settings:openConfigFolder', trustedIpcHandler(async () => {
    try {
      const configPath = store.filePath;
      if (fs.existsSync(configPath)) {
        shell.showItemInFolder(configPath);
        return { success: true, path: configPath };
      }
      const dir = path.dirname(configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      await shell.openPath(dir);
      return { success: true, path: dir };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('settings:getStorageSummary', trustedIpcHandler(async () => {
    return store.getStorageSummary();
  }));

  ipcMain.handle('settings:clearReadmeCache', trustedIpcHandler(async () => {
    try {
      return { success: true, ...store.clearCachedReadmes() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  // Project Tags
  ipcMain.handle('project:updateTags', trustedIpcHandler(async (_, { id, tags }) => {
    return store.updateProjectTags(id, tags);
  }));

  // Port Diagnostics
  ipcMain.handle('port:check', trustedIpcHandler(async (_, port) => {
    return await checkPortConflict(port);
  }));

  ipcMain.handle('ports:checkConflicts', trustedIpcHandler(async (_, portsArray, includeListening) => {
    return await checkPortsConflict(portsArray, undefined, { includeListening: includeListening === true });
  }));

  ipcMain.handle('port:kill', trustedIpcHandler(async (_, target) => {
    return await killProcess(target);
  }));

  ipcMain.handle('ports:listAll', trustedIpcHandler(async () => {
    try {
      const projects = store.getProjects();
      const ids = new Set(projects.map((p) => p.id));
      const items = [...projects, ...store.getPortfolioItems().filter((item) => (item.kind || 'service') === 'service' &&
        !ids.has(item.linkedProjectId) && !findProjectIdentity(projects, item)).map((item) => ({ ...item, id: `portfolio:${item.id}` }))];
      const runtimeMap = await getBatchProjectsRuntimeStatus([...new Set(items.map((p) => p.composePath).filter(Boolean))]);
      const projectsWithStatus = items.map((p) => ({
        ...p,
        effectiveBindings: inspectProjectPorts(p).bindings,
        status: devProcessManager.getStatus(p.id).running ? 'running' : runtimeMap[p.composePath]?.status || 'stopped'
      }));
      return await listAllOccupiedPorts(projectsWithStatus);
    } catch (err) {
      console.error('IPC ports:listAll error:', err);
      return [];
    }
  }));

  // =========================================================================
  // Portfolio ("全部项目") Isolated Management IPCs
  // =========================================================================
  async function inspectMacApp(appPath) {
    const normalizedPath = typeof appPath === 'string' ? appPath.trim().replace(/\/+$/, '') : '';
    if (!normalizedPath || !fs.existsSync(normalizedPath)) {
      return { error: '所选应用程序不存在' };
    }
    const baseName = path.basename(normalizedPath).replace(/\.app$/i, '');
    const iconDataUrl = await extractMacAppIcon(normalizedPath);
    return {
      appPath: normalizedPath,
      name: baseName,
      iconDataUrl
    };
  }

  async function enrichPortfolioAppIcon(item) {
    if (!item || typeof item !== 'object') return item;
    if ((item.kind || 'service') !== 'app' || !item.appPath || item.customIcon) return item;
    const trimmedAppPath = String(item.appPath).trim().replace(/\/+$/, '');
    if (!trimmedAppPath || !fs.existsSync(trimmedAppPath)) return item;
    const info = await inspectMacApp(trimmedAppPath);
    if (info?.iconDataUrl) {
      return { ...item, appPath: trimmedAppPath, customIcon: info.iconDataUrl };
    }
    return item;
  }

  async function launchPortfolioAppByItem(item) {
    if (!item) return { success: false, error: '未找到项目配置' };
    const trimmedAppPath = typeof item.appPath === 'string' ? item.appPath.trim() : '';
    if (trimmedAppPath) {
      if (!fs.existsSync(trimmedAppPath)) {
        return { success: false, error: `应用程序路径不存在: ${trimmedAppPath}` };
      }
      const errMsg = await shell.openPath(trimmedAppPath);
      if (errMsg) {
        return { success: false, error: errMsg };
      }
      return { success: true, launched: 'app' };
    }
    if (item.launchCommand && item.projectDir) {
      if (!fs.existsSync(item.projectDir)) {
        return { success: false, error: `项目目录不存在: ${item.projectDir}` };
      }
      await devProcessManager.start({
        id: `portfolio:${item.id}`,
        cwd: item.projectDir,
        command: item.launchCommand,
        onLog: (chunk) => pushProjectLogChunk(`portfolio:${item.id}`, '', chunk),
        onExit: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('projects:refreshed');
          }
        }
      });
      return { success: true, launched: 'command' };
    }
    return { success: false, error: '请先绑定 .app 路径或配置启动命令' };
  }

  function portfolioPaths() {
    const linked = new Map(store.getProjects().map((p) => [p.id, p.composePath]));
    return store.getPortfolioItems()
      .map((item) => linked.get(item.linkedProjectId) || item.composePath)
      .filter((file) => file && fs.existsSync(file));
  }

  ipcMain.handle('portfolio:list', trustedIpcHandler(async () => {
    return portfolioList(await getBatchProjectsRuntimeStatus([...new Set(portfolioPaths())]));
  }));

  async function portfolioList(runtimeMap) {
    const items = store.getPortfolioItems();
    const launcherById = new Map(store.getProjects().map((p) => [p.id, p]));
    return Promise.all(items.map(async (item) => {
      const kind = item.kind || 'service';
      const linked = item.linkedProjectId ? launcherById.get(item.linkedProjectId) : null;
      const hasLinked = Boolean(linked);
      const authority = linked || item;
      const effectiveCompose = authority.composePath || '';
      const effectiveDir = linked
        ? getProjectDir(linked)
        : (item.projectDir || (effectiveCompose ? path.dirname(effectiveCompose) : ''));

      if (kind === 'github') {
        return {
          ...item,
          kind: 'github',
          status: 'idle',
          pathMissing: false,
          frontendPort: null,
          frontendUrl: '',
          linkedMissing: false
        };
      }

      if (kind === 'app') {
        const hasAppPath = Boolean(item.appPath);
        const appExists = hasAppPath ? fs.existsSync(item.appPath) : false;
        const dirExists = effectiveDir ? fs.existsSync(effectiveDir) : false;
        const pathMissing = hasAppPath ? !appExists : (effectiveDir ? !dirExists : false);
        const devState = item.launchCommand
          ? devProcessManager.getStatus(`portfolio:${item.id}`)
          : { running: false, status: 'stopped' };

        return {
          ...item,
          kind: 'app',
          projectDir: effectiveDir,
          status: devState.running ? (devState.status === 'starting' ? 'starting' : 'running') : 'idle',
          pathMissing,
          frontendPort: null,
          frontendUrl: '',
          linkedMissing: false
        };
      }

      const composeExists = Boolean(effectiveCompose && fs.existsSync(effectiveCompose));
      const dirExists = Boolean(effectiveDir && fs.existsSync(effectiveDir));
      const devId = hasLinked ? linked.id : `portfolio:${item.id}`;
      const devState = devProcessManager.getStatus(devId);
      const runtime =
        effectiveCompose && runtimeMap[effectiveCompose]
          ? runtimeMap[effectiveCompose]
          : { status: 'stopped', healthStatus: '', containers: [] };

      const status = devState.running
        ? (launching.has(devId) ? 'starting' : 'running')
        : (runtime.status === 'running' ? 'running' : 'stopped');

      const localInfo = dirExists ? detectLocalProject(effectiveDir) : {};
      const ports = inspectProjectPorts({ ...authority, projectDir: effectiveDir, composePath: effectiveCompose }, localInfo);
      if (['docker', 'docker-watch'].includes(ports.context.mode) && runtime.status === 'running' && composePortsNeedRestart(ports.composePlan, null)) {
        await recoverComposePorts(ports.composePlan);
      }
      const frontendUrl = ports.frontendUrl;

      let pathMissing = false;
      if (hasLinked) {
        const lType = linked.projectType || (linked.composePath ? 'compose' : 'local');
        pathMissing = lType === 'local' ? !dirExists : !composeExists;
      } else if (effectiveCompose) {
        pathMissing = !composeExists;
      } else if (effectiveDir) {
        pathMissing = !dirExists;
      }

      return {
        ...item,
        kind: 'service',
        projectDir: effectiveDir,
        composePath: effectiveCompose,
        hasCompose: composeExists,
        launchMode: authority.launchMode || (composeExists ? 'docker' : 'local'),
        devCommand: authority.devCommand || localInfo.devCommand || '',
        customFrontendPort: authority.customFrontendPort,
        customBackendPort: authority.customBackendPort,
        ...ports.projection,
        ...runtimePortFields(devState, runtime, ports),
        frontendUrl,
        status,
        waitingForReady: devState.readiness === 'probing' || waitingForReady(devId, status),
        readiness: devState.readiness,
        readinessError: devState.readinessError,
        healthStatus: runtime.healthStatus || '',
        pathMissing,
        linkedProjectName: linked?.name || '',
        linkedMissing: Boolean(item.linkedProjectId && !hasLinked)
      };
    }));
  }

  ipcMain.handle('portfolio:add', trustedIpcHandler(async (_, item) => {
    try {
      const enriched = await enrichPortfolioAppIcon(item);
      const saved = store.addPortfolioItem(trustedPortUpdates(enriched, {}, { add: true }));
      return { success: true, item: saved };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:addBatch', trustedIpcHandler(async (_, items) => {
    try {
      const list = Array.isArray(items) ? items : [];
      const enrichedList = await Promise.all(list.map((it) => enrichPortfolioAppIcon(it)));
      const res = store.addPortfolioItemsBatch(enrichedList.map((item) => trustedPortUpdates(item, {}, { add: true })));
      return { success: true, ...res };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:update', trustedIpcHandler(async (_, { id, updates } = {}) => {
    try {
      const result = await updateProjectPortConfig({
        load: () => {
          const item = store.getPortfolioItems().find(p => p.id === id);
          const linked = store.getProjects().find(p => p.id === item?.linkedProjectId);
          return item && { ...item, ...linked, kind: item.kind || 'service' };
        }, updates, save: (fields, token) => store.updatePortfolioItem(id, fields, token), onPortChange: invalidateProjectBrowser
      });
      if (!result) return { success: false, item: null };
      const { value, projection, ...diagnostics } = result;
      return result.success ? { ...diagnostics, item: { ...value, ...projection } } : diagnostics;
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:remove', trustedIpcHandler(async (_, id) => {
    try {
      if (launching.has('portfolio:' + id)) canceledStarts.add('portfolio:' + id);
      cancelBrowserLaunch(`portfolio:${id}`);
      await devProcessManager.stop(`portfolio:${id}`).catch(() => {});
      store.removePortfolioItem(id);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:reorder', trustedIpcHandler(async (_, orderedIds) => {
    try {
      store.reorderPortfolioItems(orderedIds);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:syncLauncher', trustedIpcHandler(async () => {
    try {
      const res = store.syncLauncherProjectsToPortfolio();
      return { success: true, ...res };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:pickMacApp', trustedIpcHandler(async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择 macOS 应用程序 (.app)',
        defaultPath: '/Applications',
        properties: ['openFile'],
        filters: [{ name: 'macOS 应用程序', extensions: ['app'] }]
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const info = await inspectMacApp(result.filePaths[0]);
      if (info.error) {
        return { canceled: false, error: info.error };
      }
      return { canceled: false, ...info };
    } catch (err) {
      return { canceled: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:inspectMacApp', trustedIpcHandler(async (_, appPath) => {
    try {
      return await inspectMacApp(appPath);
    } catch (err) {
      return { error: err.message };
    }
  }));

  function inspectPortfolioDirectory(target) {
    const local = detectLocalProject(target);
    const composeOverride = local.composeOverrides?.[0] || '';
    const ports = inspectProjectPorts({ ...local, composeOverride }, local);
    return { ...local, ...ports.projection, composeOverride, defaultUrl: ports.frontendUrl };
  }

  ipcMain.handle('portfolio:inspectDirectory', trustedIpcHandler(async (_, dirPath) => {
    try {
      if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath)) {
        return { error: '目录不存在' };
      }
      const st = fs.statSync(dirPath);
      const targetDir = st.isDirectory() ? dirPath : path.dirname(dirPath);
      return {
        dirPath: targetDir,
        name: path.basename(targetDir),
        detected: inspectPortfolioDirectory(dirPath),
        desktopInfo: detectDesktopAppProject(targetDir),
        githubUrl: parseGitRemoteOrigin(targetDir)
      };
    } catch (err) {
      return { error: err.message };
    }
  }));

  ipcMain.handle('portfolio:pickDirectory', trustedIpcHandler(async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择本地项目或工作区目录',
        properties: ['openDirectory']
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const dirPath = result.filePaths[0];
      return {
        canceled: false,
        dirPath,
        detected: inspectPortfolioDirectory(dirPath),
        desktopInfo: detectDesktopAppProject(dirPath),
        githubUrl: parseGitRemoteOrigin(dirPath)
      };
    } catch (err) {
      return { canceled: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:scanDirectory', trustedIpcHandler(async (_, rootDir) => {
    try {
      const res = scanWorkspaceDirectory(rootDir, {
        existingProjects: store.getProjects(),
        existingPortfolioItems: store.getPortfolioItems()
      });
      return { success: true, ...res };
    } catch (err) {
      return { success: false, error: err.message, candidates: [] };
    }
  }));

  ipcMain.handle('portfolio:fetchGitHub', trustedIpcHandler(async (_, url) => {
    return await fetchGitHubRepoMeta(url);
  }));

  ipcMain.handle('portfolio:fetchGitHubReadme', trustedIpcHandler(async (_, payload) => {
    if (payload && typeof payload === 'object') {
      const itemId = payload.itemId || '';
      const force = Boolean(payload.force);
      if (itemId && !force) {
        const cached = store.getPortfolioReadme(itemId);
        if (cached) return cached;
      }
      if (!payload.url && !payload.projectDir) {
        return { ok: false, notFound: true, error: '' };
      }
      const res = await fetchGitHubReadme(payload.url || '', {
        projectDir: payload.projectDir || '',
        defaultBranch: payload.defaultBranch || '',
        preferLocal: Boolean(payload.preferLocal)
      });
      if (itemId && res?.ok && res.content) {
        store.savePortfolioReadme(itemId, res.content, res.source || 'github', res.fetchedAt || Date.now());
      }
      return res;
    }
    return await fetchGitHubReadme(payload);
  }));

  ipcMain.handle('portfolio:saveReadme', trustedIpcHandler(async (_, { itemId, content, source } = {}) => {
    try {
      if (!itemId) return { success: false, error: '缺少项目 ID' };
      if (typeof content !== 'string' || !content.trim()) {
        store.clearPortfolioReadme(itemId);
        return { success: true, cleared: true };
      }
      const ok = store.savePortfolioReadme(itemId, content, source || 'manual', Date.now());
      return { success: ok, error: ok ? '' : '保存项目介绍失败' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:addToLauncher', trustedIpcHandler(async (_, id) => {
    try {
      const item = store.getPortfolioItems().find((p) => p.id === id);
      if (!item) return { success: false, error: '未找到该项目' };

      const projectsList = store.getProjects();
      if (item.linkedProjectId) {
        const existingLinked = projectsList.find((p) => p.id === item.linkedProjectId);
        if (existingLinked) {
          return { success: true, project: existingLinked, alreadyLinked: true, item };
        }
      }

      const targetCompose = (item.composePath || '').trim();
      const targetDir = (item.projectDir || (targetCompose ? path.dirname(targetCompose) : '')).trim();
      const targetAppPath = (item.appPath || '').trim();
      if (!targetDir && !targetCompose && !targetAppPath) {
        return {
          success: false,
          needsDir: true,
          error: '请先在配置中绑定本地项目目录、.app 应用或 docker-compose.yml 后再加入启动台'
        };
      }

      if (targetAppPath && !targetDir && !targetCompose && !fs.existsSync(targetAppPath)) {
        return { success: false, error: `应用程序路径不存在: ${targetAppPath}` };
      }
      if (targetDir && !fs.existsSync(targetDir) && (!targetCompose || !fs.existsSync(targetCompose)) && !targetAppPath) {
        return { success: false, needsDir: true, error: '绑定的本地项目目录不存在，请重新选择' };
      }

      const matched = findProjectIdentity(projectsList, { composePath: targetCompose, appPath: targetAppPath, projectDir: targetDir });
      if (matched) {
        const updatedItem = store.updatePortfolioItem(id, {
          linkedProjectId: matched.id
        });
        return { success: true, project: matched, linkedExisting: true, item: updatedItem };
      }

      // Desktop .app without projectDir/composePath
      if (targetAppPath && !targetDir && !targetCompose) {
        const appName = (item.name || path.basename(targetAppPath, '.app') || 'app').trim();
        const baseSlug = appName.toLowerCase().replace(/[^a-z0-9_-]/g, '_').replace(/^_+|_+$/g, '') || 'app';
        const newProject = {
          id: `${baseSlug}_${Date.now().toString(36)}`,
          name: appName,
          projectDir: '',
          projectType: 'app',
          launchMode: 'app',
          appPath: targetAppPath,
          composePath: '',
          devCommand: '',
          tech: item.tech || 'macOS App',
          frontendPort: null,
          frontendUrl: '',
          description: item.description || 'macOS 桌面应用',
          tags: Array.isArray(item.tags) ? [...item.tags] : [],
          customIcon: item.customIcon || null,
          customEmoji: item.customEmoji || null,
          customTech: item.customTech || null,
          customBgGradient: item.customBgGradient || null,
          pinned: false
        };
        const savedProj = store.addProject(newProject);
        const updatedItem = store.updatePortfolioItem(id, {
          linkedProjectId: savedProj.id
        });
        updateTrayMenu();
        return { success: true, project: savedProj, item: updatedItem };
      }

      const detected = targetDir && fs.existsSync(targetDir) ? detectLocalProject(targetDir) : {};
      const effectiveCompose = targetCompose && fs.existsSync(targetCompose)
        ? targetCompose
        : (detected.hasCompose && detected.composePath ? detected.composePath : '');
      const hasCompose = Boolean(effectiveCompose && fs.existsSync(effectiveCompose));
      const composeOverride = item.composeOverride ?? detected.composeOverrides?.[0] ?? '';
      const inspected = inspectProjectCompose({ composePath: effectiveCompose, composeOverride });

      const folderName = path.basename(targetDir || path.dirname(effectiveCompose));
      const baseSlug = (item.name || folderName || 'project')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '') || 'project';
      const newId = `${baseSlug}_${Date.now().toString(36)}`;

      const detectedTech = inspected?.tech && inspected.tech !== 'Docker'
        ? inspected.tech
        : (detected.tech || (hasCompose ? 'Docker' : ''));
      const finalTech = item.tech && !['GitHub', 'macOS App', 'Electron', 'Tauri'].includes(item.tech)
        ? item.tech
        : detectedTech;

      const frontendUrl = item.frontendUrl || inspected?.defaultUrl || detected.defaultUrl || '';
      const devCommand = (item.devCommand || item.launchCommand || detected.devCommand || '').trim();

      const newProject = {
        id: newId,
        name: (item.name || inspected?.orbProjectName || folderName).trim(),
        projectDir: targetDir || path.dirname(effectiveCompose),
        projectType: hasCompose ? 'compose' : 'local',
        launchMode: hasCompose ? 'docker' : 'local',
        composePath: effectiveCompose,
        composeOverride,
        appPath: targetAppPath,
        devCommand,
        processMode: item.processMode,
        readyTimeoutMs: item.readyTimeoutMs,
        healthCheckUrl: item.healthCheckUrl,
        frontendUrlSource: item.frontendUrlSource,
        tech: finalTech,
        frontendPort: item.frontendPort,
        backendPort: item.backendPort,
        customFrontendPort: item.customFrontendPort,
        customBackendPort: item.customBackendPort,
        frontendUrl,
        description:
          item.description ||
          (devCommand ? `本地命令: ${devCommand}` : (hasCompose ? `Docker Compose 项目 (${finalTech})` : '本地开发项目')),
        tags: Array.isArray(item.tags) ? [...item.tags] : [],
        customIcon: item.customIcon || null,
        customEmoji: item.customEmoji || null,
        customTech: item.customTech || null,
        customBgGradient: item.customBgGradient || null,
        pinned: false
      };

      const savedProj = store.addProject(trustedPortUpdates(newProject, {}, { add: true }));
      const updatedItem = store.updatePortfolioItem(id, { linkedProjectId: savedProj.id, kind: 'service' });
      updateTrayMenu();
      return { success: true, project: savedProj, item: updatedItem };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:launchApp', trustedIpcHandler(async (_, id) => {
    try {
      const item = store.getPortfolioItems().find((p) => p.id === id);
      return await runLaunch(`portfolio:${id}`, () => launchPortfolioAppByItem(item));
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));

  ipcMain.handle('portfolio:startItem', trustedIpcHandler(async (_, id) => {
    try {
      const item = store.getPortfolioItems().find((p) => p.id === id);
      if (!item) return { success: false, error: '未找到该项目' };

      const linked = item.linkedProjectId
        ? store.getProjects().find((p) => p.id === item.linkedProjectId)
        : null;
      if (linked) {
        return await startLauncherProject({
          id: linked.id,
          composePath: linked.composePath || '',
          targetUrl: linked.frontendUrl
        });
      }

      return await runLaunch(`portfolio:${id}`, () => launchStandalone(item));
    } catch (err) {
      return launchFailure(err);
    }
  }));

  async function launchStandalone(item) {
    cancelBrowserLaunch(`portfolio:${item.id}`);
    if ((item.kind || 'service') === 'app') {
      return await launchPortfolioAppByItem(item);
    }

    if ((item.kind || 'service') === 'service') {
      return launchProject({ id: `portfolio:${item.id}` }, item);
    }

    return { success: false, error: '当前项目类型不支持本地启动' };
  }

  ipcMain.handle('portfolio:stopItem', trustedIpcHandler(async (_, id) => {
    try {
      const item = store.getPortfolioItems().find((p) => p.id === id);
      if (!item) return { success: false, error: '未找到该项目' };
      const linked = item.linkedProjectId
        ? store.getProjects().find((p) => p.id === item.linkedProjectId)
        : null;
      if (linked) {
        return await stopLauncherProject({ id: linked.id, composePath: linked.composePath || '' });
      }
      if (launching.has('portfolio:' + id)) canceledStarts.add('portfolio:' + id);
      await devProcessManager.stop(`portfolio:${item.id}`).catch(() => {});
      if (item.launchMode === 'hybrid') {
        await stopOwnedMiddleware(`portfolio:${item.id}`);
      } else if (item.composePath) {
        const { overrideFile, extraEnv } = composeOptions(item);
        await stopComposeIfRunning(item.composePath, overrideFile, extraEnv);
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }));
}
