const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // OrbStack
  checkOrbStatus: () => ipcRenderer.invoke('orb:checkStatus'),
  ensureOrbRunning: () => ipcRenderer.invoke('orb:ensureRunning'),
  getOrbStackDeployedProjects: () => ipcRenderer.invoke('orb:getDeployedProjects'),

  getUsage: () => ipcRenderer.invoke('usage:list'),
  clearUsage: () => ipcRenderer.invoke('usage:clear'),
  recordOpen: (id) => ipcRenderer.invoke('usage:open', id),

  // Projects
  listProjects: (options) => ipcRenderer.invoke('projects:list', options),
  startProject: (id, composePath, targetUrl, options = {}) =>
    ipcRenderer.invoke('project:start', { id, composePath, targetUrl, ...options }),
  stopProject: (id, composePath) => ipcRenderer.invoke('project:stop', { id, composePath }),
  restartProject: (id, composePath) => ipcRenderer.invoke('project:restart', { id, composePath }),
  rebuildProject: (composePathOrParams) =>
    ipcRenderer.invoke(
      'project:rebuild',
      typeof composePathOrParams === 'string' ? { composePath: composePathOrParams } : (composePathOrParams || {})
    ),
  pullProject: (composePath) => ipcRenderer.invoke('project:pull', { composePath }),
  resetProjectVolumes: (composePath) => ipcRenderer.invoke('project:resetVolumes', { composePath }),
  pingRoute: (targetUrl) => ipcRenderer.invoke('project:ping', targetUrl),
  exportWorkspace: () => ipcRenderer.invoke('workspace:export'),
  importWorkspace: () => ipcRenderer.invoke('workspace:import'),
  setTheme: (theme) => ipcRenderer.invoke('window:setTheme', theme),
  getProjectEnv: (composePath, fileName) => ipcRenderer.invoke('project:getEnv', { composePath, fileName }),
  saveProjectEnv: (composePath, content, fileName = '.env') => ipcRenderer.invoke('project:saveEnv', { composePath, content, fileName }),
  openDatabaseClient: (uri) => ipcRenderer.invoke('database:openClient', uri),
  dumpDatabase: (params) => ipcRenderer.invoke('db:dump', params),
  restoreDatabase: (params) => ipcRenderer.invoke('db:restore', params),
  getProjectResourceUsage: (composePath) => ipcRenderer.invoke('project:stats', composePath),
  updateProject: (id, updates) => ipcRenderer.invoke('project:updateConfig', { id, updates }),
  pickIconImage: () => ipcRenderer.invoke('project:pickIcon'),
  importProject: () => ipcRenderer.invoke('projects:import'),
  importProjectPath: (filePath) => ipcRenderer.invoke('projects:importPath', filePath),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || '';
    }
  },
  addProject: (project) => {
    const clean = project ? JSON.parse(JSON.stringify(project)) : {};
    return ipcRenderer.invoke('projects:add', clean);
  },
  removeProject: (id) => ipcRenderer.invoke('project:remove', id),
  reorderProjects: (orderedIds) => ipcRenderer.invoke('projects:reorder', orderedIds),
  relocateProject: (id) => ipcRenderer.invoke('project:relocate', id),
  getComposeContent: (composePath) => ipcRenderer.invoke('project:getComposeContent', composePath),
  openComposeFile: (composePath) => ipcRenderer.invoke('project:openComposeFile', composePath),
  runProjectScript: (params) => ipcRenderer.invoke('project:runScript', params),
  sleepAll: () => ipcRenderer.invoke('projects:sleepAll'),

  // Database Snapshots
  listDatabaseBackups: (composePath, serviceName) => ipcRenderer.invoke('db:listBackups', { composePath, serviceName }),
  restoreDatabaseFromFile: (params) => ipcRenderer.invoke('db:restoreFile', params),
  revealBackupFile: (filePath) => ipcRenderer.invoke('db:revealBackup', filePath),

  // Container Terminal
  execContainer: (containerName) => ipcRenderer.invoke('terminal:execContainer', containerName),
  execDbShell: (params) => ipcRenderer.invoke('terminal:execDbShell', params),


  // System & Stats
  getStats: () => ipcRenderer.invoke('system:stats'),
  pruneSystem: () => ipcRenderer.invoke('system:prune'),
  getDockerDiskUsage: () => ipcRenderer.invoke('system:diskUsage'),
  pruneDockerResources: (options) => ipcRenderer.invoke('system:pruneSelected', options),
  detectInstalledTools: () => ipcRenderer.invoke('system:detectTools'),

  // Microservice Individual Controls
  startService: (composePath, serviceName) => ipcRenderer.invoke('service:start', { composePath, serviceName }),
  stopService: (composePath, serviceName) => ipcRenderer.invoke('service:stop', { composePath, serviceName }),
  restartService: (composePath, serviceName) => ipcRenderer.invoke('service:restart', { composePath, serviceName }),
  startMiddlewareServices: (composePath, middlewareNames) => ipcRenderer.invoke('service:startMiddleware', { composePath, middlewareNames }),

  // Streaming & Static Logs
  getProjectLogs: (composePath, tail = 120, serviceName = '', projectId = '') =>
    ipcRenderer.invoke('project:logs', { composePath, tail, serviceName, projectId }),
  startLogStream: (composePath, tail = 120, serviceName = '', projectId = '') =>
    ipcRenderer.invoke('project:startLogStream', { composePath, tail, serviceName, projectId }),
  stopLogStream: (composePath, projectId = '') =>
    ipcRenderer.invoke('project:stopLogStream', { composePath, projectId }),
  onLogStreamData: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('project:logStreamData', handler);
    return () => ipcRenderer.removeListener('project:logStreamData', handler);
  },

  // Settings & Preferences
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (updates) => ipcRenderer.invoke('settings:update', updates),
  openConfigFolder: () => ipcRenderer.invoke('settings:openConfigFolder'),
  getStorageSummary: () => ipcRenderer.invoke('settings:getStorageSummary'),
  clearReadmeCache: () => ipcRenderer.invoke('settings:clearReadmeCache'),

  // Project Tags
  updateProjectTags: (id, tags) => ipcRenderer.invoke('project:updateTags', { id, tags }),

  // System Events
  onProjectsRefreshed: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('projects:refreshed', handler);
    return () => ipcRenderer.removeListener('projects:refreshed', handler);
  },
  onOpenProjectLogs: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('project:openLogs', handler);
    return () => ipcRenderer.removeListener('project:openLogs', handler);
  },
  onProjectProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('project:progress', handler);
    return () => ipcRenderer.removeListener('project:progress', handler);
  },

  // Browser & Native Launchers
  openUrl: (url) => ipcRenderer.invoke('browser:openUrl', url),
  openInEditor: (projectPath, editor) => ipcRenderer.invoke('ide:open', { projectPath, editor }),
  openInTerminal: (projectPath, terminal) => ipcRenderer.invoke('terminal:open', { projectPath, terminal }),
  showInFinder: (projectPath) => ipcRenderer.invoke('finder:show', projectPath),

  // Port Diagnostics
  checkPortConflict: (port) => ipcRenderer.invoke('port:check', port),
  checkPortsConflict: (ports, includeListening) => ipcRenderer.invoke('ports:checkConflicts', ports, includeListening === true),
  killPortProcess: (pid) => ipcRenderer.invoke('port:kill', pid),
  listAllPorts: () => ipcRenderer.invoke('ports:listAll'),

  // Portfolio ("全部项目")
  listPortfolioItems: () => ipcRenderer.invoke('portfolio:list'),
  addPortfolioItem: (item) => {
    const clean = item ? JSON.parse(JSON.stringify(item)) : {};
    return ipcRenderer.invoke('portfolio:add', clean);
  },
  addPortfolioItemsBatch: (items) => {
    const clean = Array.isArray(items) ? JSON.parse(JSON.stringify(items)) : [];
    return ipcRenderer.invoke('portfolio:addBatch', clean);
  },
  updatePortfolioItem: (id, updates) => {
    const clean = updates ? JSON.parse(JSON.stringify(updates)) : {};
    return ipcRenderer.invoke('portfolio:update', { id, updates: clean });
  },
  removePortfolioItem: (id) => ipcRenderer.invoke('portfolio:remove', id),
  reorderPortfolioItems: (orderedIds) => ipcRenderer.invoke('portfolio:reorder', orderedIds),
  syncLauncherToPortfolio: () => ipcRenderer.invoke('portfolio:syncLauncher'),
  pickMacApp: () => ipcRenderer.invoke('portfolio:pickMacApp'),
  inspectMacAppPath: (appPath) => ipcRenderer.invoke('portfolio:inspectMacApp', appPath),
  inspectPortfolioDirectory: (dirPath) => ipcRenderer.invoke('portfolio:inspectDirectory', dirPath),
  pickPortfolioDirectory: () => ipcRenderer.invoke('portfolio:pickDirectory'),
  scanPortfolioDirectory: (rootDir) => ipcRenderer.invoke('portfolio:scanDirectory', rootDir),
  fetchGitHubRepo: (url) => ipcRenderer.invoke('portfolio:fetchGitHub', url),
  fetchGitHubReadme: (payload) => ipcRenderer.invoke('portfolio:fetchGitHubReadme', payload),
  savePortfolioReadme: (payload) => ipcRenderer.invoke('portfolio:saveReadme', payload),
  addPortfolioItemToLauncher: (id) => ipcRenderer.invoke('portfolio:addToLauncher', id),
  launchPortfolioApp: (id) => ipcRenderer.invoke('portfolio:launchApp', id),
  startPortfolioItem: (id) => ipcRenderer.invoke('portfolio:startItem', id),
  stopPortfolioItem: (id) => ipcRenderer.invoke('portfolio:stopItem', id)
});
