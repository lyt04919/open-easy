<template>
  <div
    class="h-screen w-screen flex flex-col overflow-hidden font-sans select-none relative transition-colors duration-200"
    :class="isDark ? 'bg-[#191e20] text-zinc-100 dark' : 'bg-[#f9faf9] text-zinc-900'"
    @dragenter="handleDragEnter"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    <!-- External File/Folder Drag & Drop Overlay -->
    <Transition name="oil-modal">
      <div
        v-if="isDragging"
        class="oil-modal-card absolute inset-0 z-50 pointer-events-none flex items-center justify-center bg-black/40 backdrop-blur-sm border-2 border-dashed border-emerald-500/80 m-3 rounded-3xl"
      >
        <div class="px-7 py-5 rounded-2xl bg-zinc-900/95 border border-emerald-500/40 shadow-2xl flex flex-col items-center space-y-2 text-center">
          <FolderOpen :size="36" class="text-emerald-400" />
          <div>
            <h3 class="text-sm font-bold text-white">
              {{ activeSection === 'portfolio' ? '松开鼠标即可收录到「全部项目」' : '松开鼠标即可导入项目' }}
            </h3>
            <p class="text-xs text-zinc-300 mt-1">
              {{ activeSection === 'portfolio' ? '支持本地代码目录、macOS .app 软件或 docker-compose.yml' : '支持本地 Node / Python / Go 项目目录或 docker-compose.yml' }}
            </p>
          </div>
        </div>
      </div>
    </Transition>

    <div class="flex flex-1 min-h-0">
      <aside class="w-44 shrink-0 flex flex-col bg-[#eaf0eb] dark:bg-[#181e1d] border-r border-black/5 dark:border-white/10">
        <div class="window-drag flex shrink-0 items-center gap-2 px-3.5 pt-11 pb-3 text-base font-bold tracking-tight">
          <img src="../build/icon.png" alt="" width="32" height="32" class="shrink-0" />
          <span>Open-Easy</span>
        </div>
        <div class="flex-1 overflow-y-auto px-2.5 pb-2">
          <nav aria-label="工作区" class="grid gap-0.5">
            <button
              v-for="tab in baseFilterTabs"
              :key="tab.id"
              @click="openLauncherFilter(tab.id)"
              :aria-current="isLauncherFilter(tab.id) ? 'page' : undefined"
              class="workspace-nav-button"
            >
              <component :is="tab.icon" :size="15" />
              <span>{{ tab.label }}</span>
              <span class="ml-auto text-[11px] tabular-nums opacity-75">{{ tab.count }}</span>
            </button>
            <button @click="openPortfolioView" :aria-current="activeSection === 'portfolio' ? 'page' : undefined" class="workspace-nav-button">
              <Folder :size="15" /> 全部项目
            </button>
            <button @click="openPortsView()" :aria-current="activeSection !== 'portfolio' && currentView === 'ports' ? 'page' : undefined" class="workspace-nav-button">
              <Network :size="15" /> 端口管理
            </button>
          </nav>
          <section v-if="!searchQuery.trim() && recent.length" class="mt-4 border-t border-zinc-200 dark:border-zinc-800 pt-3">
            <div class="flex justify-between items-center mb-2">
              <h2 class="text-xs font-semibold">最近使用</h2>
              <button class="text-[11px] text-zinc-500 hover:text-emerald-600 cursor-pointer" @click="clearUsage">清除记录</button>
            </div>
            <div class="grid gap-0.5">
              <button v-for="p in recent" :key="p.key" @click="activateProject(p)" :title="p.name + ' · ' + relativeTime(p)" class="oil-btn flex items-center gap-2 min-w-0 px-2 py-1.5 rounded-xl text-left hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer">
                <img v-if="p.customIcon" :src="p.customIcon" class="w-6 h-6 rounded-md object-cover shrink-0" alt="" />
                <span v-else class="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <span v-if="p.customEmoji">{{ p.customEmoji }}</span>
                  <TechIcon v-else :name="p.customTech || p.tech" :size="13" />
                </span>
                <span class="min-w-0"><strong class="block text-xs font-medium truncate" :title="p.name">{{ p.name }}</strong>

                </span>
              </button>
            </div>
          </section>
        </div>
        <div class="shrink-0 border-t border-black/5 dark:border-white/10 px-2.5 py-2">
          <button @click="toggleTheme" class="workspace-nav-button w-full">
            <component :is="isDark ? Sun : Moon" :size="15" /> {{ isDark ? '浅色外观' : '深色外观' }}
          </button>
          <button @click="showSettingsModal = true" class="workspace-nav-button w-full">
            <Settings :size="15" /> 偏好设置
          </button>
        </div>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col">
        <Header
          ref="headerRef"
          @submit-search="submitSearch"
          :workspace-title="workspaceTitle"
          :show-add-project="activeSection === 'portfolio' || currentView !== 'ports'"
          v-model:searchQuery="searchQuery"
          :search-placeholder="headerSearchPlaceholder"
          :active-count="runningCount"
          :has-conflict="totalConflictsCount > 0"
          :sleeping-all="sleepingAll"
          :is-dark="isDark"
          @sleep-all="handleSleepAll"
          @add-project="handleHeaderAddProject"
          @import-project="handleHeaderAddProject"
          @open-command-palette="showCommandPalette = true"
          @open-ports="openPortsView()"
          @clean-cache="handleCleanCache"
          @export-config="handleExportWorkspace"
          @import-config="handleImportWorkspace"
          @toggle-theme="toggleTheme"
          @open-settings="showSettingsModal = true"
        />

        <!-- Main Single-Axis Workspace Stage -->
        <main class="flex-1 overflow-y-auto px-5 py-4">
          <div class="max-w-[920px] mx-auto">
            <!-- Separate Portfolio ("全部项目") Workspace -->
            <template v-if="activeSection === 'portfolio'">
              <PortfolioView ref="portfolioView"
                :items="portfolioItems"
                :launcher-projects="projects"
                :search-query="searchQuery"
                v-model:viewMode="portfolioViewMode"
                :starting-ids="startingPortfolioIds"
                :stopping-ids="stoppingPortfolioIds"
                @open-add="openPortfolioAddModal"
                @sync-launcher="handleSyncLauncherToPortfolio"
                @open-detail="openPortfolioDetail"
                @start-item="handleStartPortfolioItem"
                @stop-item="handleStopPortfolioItem"
                @launch-app="handleLaunchPortfolioApp"
                @open-url="handleOpenBrowser"
                @open-editor="dir => handleOpenEditor(dir)"
                @open-terminal="dir => handleOpenTerminal(dir)"
                @show-finder="p => handleShowFinder(p)"
                @toggle-pin="handleTogglePortfolioPin"
                @card-contextmenu="handlePortfolioContextMenu"
                @clear-search="searchQuery = ''"
              />
            </template>

            <!-- Port Manager View -->
            <template v-else-if="currentView === 'ports'">
              <PortManagerView
                :initial-category="portCategory"
                :projects="projects"
                :portfolio-items="portfolioItems"
                v-model:searchQuery="searchQuery"
                @notify="e => toast(e.icon, e.msg)"
                @ports-updated="handlePortsUpdated"
              />
            </template>

            <!-- Primary Launcher Workspace (Grid / Optional List) -->
            <template v-else>
              <div class="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <!-- Optional Custom Tag Filter Chips -->
                  <button
                    v-for="tag in allUniqueTags"
                    :key="tag"
                    @click="activeFilter = activeFilter === `tag:${tag}` ? 'all' : `tag:${tag}`"
                    :class="activeFilter === `tag:${tag}`
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 font-semibold'
                      : 'bg-white/70 hover:bg-white dark:bg-zinc-800/70 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/70 dark:border-zinc-700/70'"
                    class="oil-btn px-2.5 py-1 rounded-xl text-[11px] cursor-pointer"
                  >
                    #{{ tag }}
                  </button>
                </div>

                <!-- Right: Count & Compact View Switch -->
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-[11px] text-zinc-600 dark:text-zinc-400">
                    共 {{ displayedProjects.length }} 个项目
                  </span>

                  <div class="relative inline-grid grid-cols-2 p-0.5 rounded-xl bg-zinc-200/60 dark:bg-zinc-800/80 text-xs">
                    <span
                      aria-hidden="true"
                      class="oil-sliding-pill absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/2)] rounded-lg bg-white dark:bg-zinc-700 shadow-xs pointer-events-none"
                      :style="{ transform: `translateX(${currentView === 'launchpad' ? 100 : 0}%)` }"
                    ></span>
                    <button
                      @click="setLauncherView('list')"
                      :class="currentView === 'list' ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'"
                      class="oil-btn relative z-10 px-2 py-1 rounded-lg flex items-center justify-center cursor-pointer"
                      title="极简启动列表视图"
                    >
                      <List :size="13" />
                    </button>
                    <button
                      @click="setLauncherView('launchpad')"
                      :class="currentView === 'launchpad' ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'"
                      class="oil-btn relative z-10 px-2 py-1 rounded-lg flex items-center justify-center cursor-pointer"
                      title="图标网格视图"
                    >
                      <LayoutGrid :size="13" />
                    </button>
                  </div>
                </div>
              </div>

              <!-- Empty State 1: Fresh Workspace -->
              <div
                v-if="totalProjectsCount === 0"
                class="launcher-surface rounded-2xl p-10 flex flex-col items-center justify-center text-center my-6"
              >
                <div class="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mb-3">
                  <Rocket :size="22" class="text-emerald-600 dark:text-emerald-400" />
                </div>
                <h2 class="text-sm font-bold text-zinc-900 dark:text-zinc-100 mb-1">把你常用的本地项目放进来</h2>
                <p class="text-xs text-zinc-600 dark:text-zinc-400 mb-5 max-w-md leading-relaxed">
                  无论是 <code class="font-mono">pnpm dev</code> / Python / Go 本地热更新项目，还是 Docker Compose 项目，都可以一键启停、改端口与看日志。
                </p>
                <div class="flex items-center gap-2.5">
                  <button
                    @click="handleFinderImport"
                    class="oil-btn px-4 py-2 rounded-xl bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderPlus :size="14" />
                    <span>导入本地项目目录</span>
                  </button>
                  <button
                    @click="showSyncModal = true"
                    class="oil-btn px-4 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw :size="13" />
                    <span>同步 OrbStack 项目</span>
                  </button>
                </div>
              </div>

              <!-- Empty State 2: Filter without match -->
              <div
                v-else-if="displayedProjects.length === 0"
                class="launcher-surface rounded-2xl py-12 flex flex-col items-center justify-center text-center gap-2"
              >
                <Search :size="24" class="text-zinc-400" />
                <p class="text-xs font-medium text-zinc-700 dark:text-zinc-300">未找到匹配的项目</p>
                <button
                  @click="resetFilters"
                  class="oil-btn text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  清空搜索与筛选
                </button>
              </div>

              <!-- Primary Clean Single-Container Launcher List -->
              <div
                v-else-if="currentView === 'list'"
                ref="listContainerRef"
                class="launcher-surface rounded-2xl overflow-hidden divide-y divide-zinc-200/70 dark:divide-zinc-800/80"
              >
                <ProjectListItem
                  v-for="(proj, idx) in displayedProjects"
                  :key="proj.id"
                  :project="proj"
                  :has-conflict="getProjectConflicts(proj).length > 0"
                  :conflicts-list="getProjectConflicts(proj)"
                  :is-focused="keyboardNavActive && focusedIndex === idx && !selectedProject && !showSyncModal && !showCommandPalette && !showPruneModal && !showSettingsModal"
                  :is-stopping="stoppingProjectIds.has(proj.id)"
                  :starting-stage-text="projectProgressText[proj.id] || ''"
                  @activate="activateProject"
                  @open-detail="openDetail"
                  @quick-open="activateProject(proj)"
                  @quick-start="activateProject"
                  @rebuild-start="handleRebuildStart"
                  @stop-project="handleStopProject"
                  @restart-project="handleRestartProject"
                  @toggle-mode="handleToggleMode"
                  @toggle-pin="handleTogglePin"
                  @open-editor="p => handleOpenEditor(p.projectDir || p.composePath)"
                  @open-terminal="p => handleOpenTerminal(p.projectDir || p.composePath)"
                  @open-logs="p => openDetail(p, 'logs')"
                  @card-contextmenu="handleProjectContextMenu"
                  @kill-conflict="handleCardKillConflict"
                  @relocate-project="handleRelocateProject"
                  @drag-start="handleCardDragStart"
                  @drag-drop="handleCardDragDrop"
                  @drag-end="draggingProjectId = null"
                />
              </div>

              <!-- Secondary Compact Launchpad Icon Grid -->
              <div
                v-else-if="currentView === 'launchpad'"
                class="grid grid-cols-3 min-[816px]:grid-cols-4 min-[1200px]:grid-cols-5 min-[1456px]:grid-cols-6 gap-y-7 gap-x-4 px-2 py-4"
              >
                <AppIcon
                  @drag-start="handleCardDragStart"
                  @drag-drop="handleCardDragDrop"
                  @drag-end="draggingProjectId = null"
                  v-for="(proj, idx) in displayedProjects"
                  :key="proj.id"
                  :project="proj"
                  :is-focused="keyboardNavActive && focusedIndex === idx && !selectedProject && !showSyncModal && !showCommandPalette && !showPruneModal && !showSettingsModal"
                  @activate="activateProject"
                  @open-detail="openDetail"
                  @quick-open="activateProject(proj)"
                  @quick-start="activateProject"
                  @toggle-mode="handleToggleMode"
                  @toggle-pin="handleTogglePin"
                  @card-contextmenu="handleProjectContextMenu"
                />
              </div>
            </template>
          </div>
        </main>

        <footer class="shrink-0 h-9 px-5 flex items-center gap-4 text-[11px] text-zinc-600 dark:text-zinc-400 border-t border-black/10 dark:border-white/10">
          <button @click="checkOrb()" class="flex gap-2 items-center cursor-pointer"><span class="size-2 rounded-full" :class="orbRunning ? 'bg-emerald-500' : 'bg-zinc-400'"></span>Docker {{ orbRunning ? '已连接' : '待机' }}</button>
          <span>{{ runningCount }} 个项目运行中</span>
          <span v-if="orbRunning" class="hidden min-[840px]:inline">{{ stats.memoryMB }} MB</span>
          <button v-if="Object.keys(jobs).length" class="text-emerald-700 dark:text-emerald-400 cursor-pointer" @click="visibleId = visibleId ? '' : Object.keys(jobs).at(-1)">启动任务 · {{ Object.keys(jobs).length }}</button>
          <button class="ml-auto cursor-pointer" @click="openPortsView()">端口管理</button>
        </footer>
      </div>
    </div>
    <div v-if="envItem" class="fixed inset-8 overflow-auto z-[100] bg-white dark:bg-zinc-900 shadow-xl rounded-xl p-4"><button @click="envItem = null">关闭</button><EnvEditorDrawer :project="envItem" :show="true" @close="envItem = null" @toast="toast" /></div>
    <div v-if="logItem" class="fixed inset-x-6 bottom-10 z-[100] bg-white dark:bg-zinc-900 shadow-xl rounded-xl p-4"><button @click="logItem = null">关闭日志</button><LogsDrawer :project="logItem" :show="true" @close="logItem = null" /></div>
    <LaunchFeedback
      :jobs="jobs" :selected="visibleId" :owner="conflictOwner"
      :projects="projects" :portfolio-items="portfolioItems" :conflicts="conflicts" :busy="recoveringJobs.has(visibleId)"
      @select="visibleId = $event" @dismiss="dismiss" @action="jobAction"
    />

    <!-- Project Detail Modal (Compact 2-Tab Window) -->
    <Transition name="oil-modal">
      <ProjectDetailModal
        v-if="selectedProject"
        :project="selectedProject"
        :projects="projects"
        :portfolio-items="portfolioItems"
        :save-config="handleUpdateConfig"
        :conflict-info="getProjectConflicts(selectedProject).find(({ port }) => port === selectedProject.frontendPort)"
        :conflicts-list="getProjectConflicts(selectedProject)"
        :is-stopping="stoppingProjectIds.has(selectedProject.id)"
        :starting-text="projectProgressText[selectedProject.id] || startingText"
        :initial-tab="detailInitialTab"
        :initial-log-service="detailLogService"
        :last-start-error="projectStartErrors[selectedProject.id] || ''"
        @close="closeDetail"
        @start-project="handleStartProject"
        @rebuild-start="handleRebuildStart"
        @stop-project="handleStopProject"
        @restart-project="handleRestartProject"
        @open-browser="url => handleOpenBrowser(url, selectedProject)"
        @open-editor="handleOpenEditor"
        @open-terminal="handleOpenTerminal"
        @show-finder="handleShowFinder"
        @toggle-pin="handleTogglePin"
        @kill-conflict-process="handleKillConflict"
        @update-url="handleUpdateUrl"
        @update-icon="handleUpdateIcon"
        @update-tags="handleUpdateTags"
        @update-scripts="handleUpdateScripts"
        @update-config="handleUpdateConfig"
        @relocate-project="handleRelocateProject"
        @remove-project="handleRemoveProject"
        @refresh-projects="refreshProjects"
        @notify="e => toast(e.icon, e.msg)"
      />
    </Transition>

    <!-- Portfolio Detail Modal -->
    <Transition name="oil-modal">
      <PortfolioDetailModal
        v-if="selectedPortfolioItem"
        :item="selectedPortfolioItem"
        :focus-ports="portfolioFocusPorts"
        :projects="projects"
        :portfolio-items="portfolioItems"
        :save-config="handleUpdatePortfolioItem"
        :is-starting="startingPortfolioIds.has(selectedPortfolioItem.id)"
        :is-stopping="stoppingPortfolioIds.has(selectedPortfolioItem.id)"
        @close="closePortfolioDetail"
        @start-item="handleStartPortfolioItem"
        @stop-item="handleStopPortfolioItem"
        @launch-app="handleLaunchPortfolioApp"
        @open-url="url => handleOpenBrowser(url, selectedPortfolioItem)"
        @open-editor="dir => handleOpenEditor(dir)"
        @open-terminal="dir => handleOpenTerminal(dir)"
        @show-finder="p => handleShowFinder(p)"
        @toggle-pin="handleTogglePortfolioPin"
        @update-item="handleUpdatePortfolioItem"
        @remove-item="handleRemovePortfolioItem"
        @open-in-launcher="handleOpenInLauncher"
        @add-to-launcher="handleAddPortfolioToLauncher"
        @notify="e => toast(e.icon, e.msg)"
      />
    </Transition>

    <!-- Add Portfolio Item Modal -->
    <Transition name="oil-modal">
      <AddPortfolioModal
        v-if="showAddPortfolioModal"
        :initial-tab="addPortfolioInitialTab"
        :launcher-projects="projects"
        :existing-items="portfolioItems"
        @close="showAddPortfolioModal = false"
        @added="handlePortfolioAdded"
        @sync-launcher="handleSyncLauncherToPortfolio"
        @notify="e => toast(e.icon, e.msg)"
      />
    </Transition>

    <!-- Global Command Palette (⌘K) -->
    <Transition name="oil-cmd">
      <CommandPalette
        v-if="showCommandPalette"
        :projects="catalog"
        @close="showCommandPalette = false"
        @execute="handleCommandExecute"
      />
    </Transition>

    <!-- Add Project / Sync Modal -->
    <Transition name="oil-modal">
      <OrbStackSyncModal
        v-if="showSyncModal"
        :existing-projects="projects"
        @close="showSyncModal = false"
        @imported="handleProjectImported"
        @open-finder-import="handleFinderImport"
      />
    </Transition>

    <!-- Preferences Modal -->
    <Transition name="oil-modal">
      <SettingsModal
        v-if="showSettingsModal"
        @close="showSettingsModal = false"
        @saved="handleSettingsSaved"
        @theme-change="handleThemeModeChange"
        @export-config="handleExportWorkspace"
        @import-config="handleImportWorkspace"
        @sleep-all="handleSleepAll"
        @clean-cache="handleCleanCache"
      />
    </Transition>

    <!-- Visual Docker System Prune Modal -->
    <Transition name="oil-modal">
      <SystemPruneModal
        v-if="showPruneModal"
        @close="showPruneModal = false"
        @pruned="handlePruned"
        @notify="e => toast(e.icon, e.msg)"
      />
    </Transition>

    <!-- Context Menu -->
    <Transition name="oil-popover">
      <div
        v-if="contextMenu.visible && contextMenu.project"
        class="fixed z-50 w-52 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl border border-zinc-200/90 dark:border-zinc-700/80 rounded-2xl shadow-2xl p-1.5 text-xs text-zinc-700 dark:text-zinc-200 select-none"
        :style="{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px`, maxHeight: `calc(100vh - ${contextMenu.y + 10}px)`, overflowY: 'auto' }"
        @click.stop
      >
        <div class="px-2.5 py-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 truncate border-b border-zinc-100 dark:border-zinc-800 mb-1">
          {{ contextMenu.project.name }}
        </div>

        <template v-if="contextMenu.project.status === 'running'">
          <button
            @click="runMenuAction(() => handleStopProject(contextMenu.project))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Square :size="12" class="text-rose-500 fill-current shrink-0" />
            <span>停止运行</span>
          </button>
          <button
            v-if="contextMenu.project.hasCompose || contextMenu.project.composePath"
            @click="runMenuAction(() => handleStartInMode(contextMenu.project, (contextMenu.project.launchMode === 'local' || contextMenu.project.launchMode === 'hybrid') ? 'docker' : 'local'))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <RotateCw :size="12" class="text-amber-500 shrink-0" />
            <span>{{ (contextMenu.project.launchMode === 'local' || contextMenu.project.launchMode === 'hybrid') ? '切换为成品模式并重启' : '切换为开发模式并重启' }}</span>
          </button>
        </template>
        <template v-else-if="contextMenu.project.hasCompose || contextMenu.project.composePath">
          <button
            @click="runMenuAction(() => handleStartInMode(contextMenu.project, 'local'))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Play :size="12" class="text-emerald-500 fill-current shrink-0" />
            <span>开发模式启动</span>
          </button>
          <button
            @click="runMenuAction(() => handleStartInMode(contextMenu.project, 'docker'))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Box :size="12" class="text-sky-500 shrink-0" />
            <span>成品模式启动</span>
          </button>
        </template>
        <button
          v-else
          @click="runMenuAction(() => handleStartProject(contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Play :size="12" class="text-emerald-500 fill-current shrink-0" />
          <span>开发模式启动</span>
        </button>

        <button
          v-if="contextMenu.project.hasBuild && contextMenu.project.composePath"
          @click="runMenuAction(() => handleRebuildStart(contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Hammer :size="12" class="text-amber-500 shrink-0" />
          <span>重建镜像并启动</span>
        </button>

        <button
          v-if="contextMenu.project.status === 'running'"
          @click="runMenuAction(() => handleRestartProject(contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <RotateCw :size="12" class="text-zinc-500 shrink-0" />
          <span>重启项目</span>
        </button>

        <div class="my-1 border-y border-zinc-200/80 dark:border-zinc-700/80 py-1 font-semibold text-emerald-800 dark:text-emerald-300">
          <button
            @click="runMenuAction(() => openDetail(contextMenu.project, 'run'))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-emerald-500/10 flex items-center gap-2 cursor-pointer"
          >
            <ScrollText :size="12" class="shrink-0" />
            <span>查看详情</span>
          </button>
          <button
            v-if="contextMenu.project.projectType !== 'app'"
            @click="runMenuAction(() => openDetail(contextMenu.project, 'settings'))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-emerald-500/10 flex items-center gap-2 cursor-pointer"
          >
            <Settings :size="12" class="shrink-0" />
            <span>端口与启动设置</span>
          </button>
        </div>

        <button
          v-if="contextMenu.project.configMissing"
          @click="runMenuAction(() => handleRelocateProject(contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-2 cursor-pointer"
        >
          <FolderSearch :size="12" class="shrink-0" />
          <span>重新定位路径</span>
        </button>

        <button
          v-if="contextMenu.project.frontendUrl"
          @click="runMenuAction(() => handleOpenBrowser(contextMenu.project.frontendUrl, contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Globe :size="12" class="text-zinc-500 shrink-0" />
          <span>在浏览器打开</span>
        </button>

        <button
          @click="runMenuAction(() => handleOpenEditor(contextMenu.project.projectDir || contextMenu.project.composePath))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Code2 :size="12" class="text-zinc-500 shrink-0" />
          <span>在编辑器打开</span>
        </button>

        <button
          @click="runMenuAction(() => handleOpenTerminal(contextMenu.project.projectDir || contextMenu.project.composePath))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Terminal :size="12" class="text-zinc-500 shrink-0" />
          <span>在终端中打开</span>
        </button>

        <button
          @click="runMenuAction(() => handleShowFinder(contextMenu.project.projectDir || contextMenu.project.composePath))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Folder :size="12" class="text-zinc-500 shrink-0" />
          <span>在访达中显示</span>
        </button>

        <button
          @click="runMenuAction(() => handleTogglePin(contextMenu.project))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Pin :size="12" class="text-zinc-500 shrink-0" />
          <span>{{ contextMenu.project.pinned ? '取消置顶' : '置顶项目' }}</span>
        </button>

        <div class="h-px bg-zinc-100 dark:bg-zinc-800 my-1"></div>

        <button
          @click="handleContextRemoveClick(contextMenu.project.id)"
          :class="contextMenuConfirmRemove ? 'bg-rose-50 dark:bg-rose-950/60 font-semibold' : ''"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-2 cursor-pointer"
        >
          <Trash2 :size="12" class="shrink-0" />
          <span>{{ contextMenuConfirmRemove ? '再次点击确认移除' : '从工作台移除' }}</span>
        </button>
      </div>
    </Transition>

    <!-- Portfolio Context Menu -->
    <Transition name="oil-popover">
      <div
        v-if="portfolioContextMenu.visible && portfolioContextMenu.item"
        class="fixed z-50 w-52 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl border border-zinc-200/90 dark:border-zinc-700/80 rounded-2xl shadow-2xl p-1.5 text-xs text-zinc-700 dark:text-zinc-200 select-none"
        :style="{ top: `${portfolioContextMenu.y}px`, left: `${portfolioContextMenu.x}px` }"
        @click.stop
      >
        <div class="px-2.5 py-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 truncate border-b border-zinc-100 dark:border-zinc-800 mb-1">
          {{ portfolioContextMenu.item.name }}
        </div>

        <template v-if="(portfolioContextMenu.item.kind || 'service') === 'service'">
          <button
            v-if="portfolioContextMenu.item.status === 'running'"
            @click="runPortfolioMenuAction(() => handleStopPortfolioItem(portfolioContextMenu.item))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Square :size="12" class="text-rose-500 fill-current shrink-0" />
            <span>停止服务</span>
          </button>
          <button
            v-else
            @click="runPortfolioMenuAction(() => handleStartPortfolioItem(portfolioContextMenu.item))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Play :size="12" class="text-emerald-500 fill-current shrink-0" />
            <span>一键启动</span>
          </button>
          <button
            v-if="portfolioContextMenu.item.frontendUrl"
            @click="runPortfolioMenuAction(() => handleOpenBrowser(portfolioContextMenu.item.frontendUrl, portfolioContextMenu.item))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Globe :size="12" class="text-zinc-500 shrink-0" />
            <span>在浏览器打开</span>
          </button>
        </template>

        <template v-else-if="portfolioContextMenu.item.kind === 'app'">
          <button
            @click="runPortfolioMenuAction(() => handleLaunchPortfolioApp(portfolioContextMenu.item))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <AppWindow :size="12" class="text-indigo-500 shrink-0" />
            <span>打开软件</span>
          </button>
          <button
            v-if="portfolioContextMenu.item.status === 'running'"
            @click="runPortfolioMenuAction(() => handleStopPortfolioItem(portfolioContextMenu.item))"
            class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
          >
            <Square :size="12" class="text-rose-500 fill-current shrink-0" />
            <span>停止进程</span>
          </button>
        </template>

        <button
          v-if="portfolioContextMenu.item.githubUrl"
          @click="runPortfolioMenuAction(() => handleOpenBrowser(portfolioContextMenu.item.githubUrl, portfolioContextMenu.item))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <GitBranch :size="12" class="text-zinc-500 shrink-0" />
          <span>在 GitHub 打开</span>
        </button>

        <button
          @click="runPortfolioMenuAction(() => openPortfolioDetail(portfolioContextMenu.item))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <ScrollText :size="12" class="text-zinc-500 shrink-0" />
          <span>查看详情与编辑</span>
        </button>

        <button
          v-if="portfolioContextMenu.item.projectDir"
          @click="runPortfolioMenuAction(() => handleOpenEditor(portfolioContextMenu.item.projectDir))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Code2 :size="12" class="text-zinc-500 shrink-0" />
          <span>在编辑器打开</span>
        </button>

        <button
          v-if="portfolioContextMenu.item.projectDir"
          @click="runPortfolioMenuAction(() => handleOpenTerminal(portfolioContextMenu.item.projectDir))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Terminal :size="12" class="text-zinc-500 shrink-0" />
          <span>在终端中打开</span>
        </button>

        <button
          v-if="portfolioContextMenu.item.projectDir || portfolioContextMenu.item.appPath"
          @click="runPortfolioMenuAction(() => handleShowFinder(portfolioContextMenu.item.projectDir || portfolioContextMenu.item.appPath))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Folder :size="12" class="text-zinc-500 shrink-0" />
          <span>在访达中显示</span>
        </button>

        <button
          @click="runPortfolioMenuAction(() => handleTogglePortfolioPin(portfolioContextMenu.item))"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
        >
          <Pin :size="12" class="text-zinc-500 shrink-0" />
          <span>{{ portfolioContextMenu.item.pinned ? '取消置顶' : '置顶项目' }}</span>
        </button>

        <div class="h-px bg-zinc-100 dark:bg-zinc-800 my-1"></div>

        <button
          @click="handlePortfolioContextRemoveClick(portfolioContextMenu.item.id)"
          :class="portfolioMenuConfirmRemove ? 'bg-rose-50 dark:bg-rose-950/60 font-semibold' : ''"
          class="oil-btn w-full px-2.5 py-1.5 rounded-xl text-left hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-2 cursor-pointer"
        >
          <Trash2 :size="12" class="shrink-0" />
          <span>{{ portfolioMenuConfirmRemove ? '再次点击确认移除' : '从全部项目移除' }}</span>
        </button>
      </div>
    </Transition>

    <!-- Floating HUD Toast -->
    <HudToast ref="hudRef" />
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted, defineAsyncComponent } from 'vue';
import {
  FolderOpen,
  RefreshCw,
  FolderPlus,
  Search,
  Square,
  Play,
  RotateCw,
  Globe,
  Code2,
  Terminal,
  ScrollText,
  Folder,
  Pin,
  Trash2,
  FolderSearch,
  Hammer,
  Network,
  CirclePlay,
  CircleAlert,
  Settings,
  Sun,
  Moon,
  List,
  LayoutGrid,
  Rocket,
  Box,
  GitBranch,
  AppWindow
} from 'lucide-vue-next';
import { searchProjects, mergeProjects, lastUse, defaultAction } from './utils/launcher.js';
import { useLaunchFeedback } from './composables/useLaunchFeedback.js';
import LaunchFeedback from './components/LaunchFeedback.vue';
import TechIcon from './components/TechIcon.vue';
import Header from './components/Header.vue';
import ProjectListItem from './components/ProjectListItem.vue';
import AppIcon from './components/AppIcon.vue';
import PortfolioView from './components/PortfolioView.vue';
import AddPortfolioModal from './components/AddPortfolioModal.vue';
import OrbStackSyncModal from './components/OrbStackSyncModal.vue';
import HudToast from './components/HudToast.vue';
import SettingsModal from './components/SettingsModal.vue';
import PortManagerView from './components/PortManagerView.vue';
import CommandPalette from './components/CommandPalette.vue';
import SystemPruneModal from './components/SystemPruneModal.vue';
import { useTheme } from './composables/useTheme.js';
import { useKeyboardNav } from './composables/useKeyboardNav.js';
import { bindingPorts, parsePortDraft, portConfigUpdates, portLaunchMode, portRetryOccupiedSet, portRoles, portSaveError, portSaveFeedback, resolvePortConflictTarget } from './utils/portConfiguration.js';
import { stagger as staggerRows } from './utils/motionKit.js';

const ProjectDetailModal = defineAsyncComponent(() => import('./components/ProjectDetailModal.vue'));
const PortfolioDetailModal = defineAsyncComponent(() => import('./components/PortfolioDetailModal.vue'));

const headerRef = ref(null);
const hudRef = ref(null);
const listContainerRef = ref(null);

const searchQuery = ref('');
const orbRunning = ref(true);
const projects = ref([]);
const selectedProjectId = ref(null);
const selectedProject = computed(() => projects.value.find((p) => p.id === selectedProjectId.value) || null);
const startingProjectIds = ref(new Set());
const stoppingProjectIds = ref(new Set());
const sleepingAll = ref(false);
const projectProgressText = ref({});
const showSyncModal = ref(false);
const showSettingsModal = ref(false);
const showCommandPalette = ref(false);
const showPruneModal = ref(false);
const detailInitialTab = ref('run');
const detailLogService = ref('');
const projectStartErrors = ref({});
const draggingProjectId = ref(null);
const conflicts = ref({});
const startingText = ref('正在启动并探活...');
const stats = ref({ running: true, containerCount: 0, memoryMB: 0 });
const currentPollInterval = ref(5000);

const {
  isDark,
  themeMode,
  computeIsDark,
  applyTheme,
  handleThemeModeChange,
  initTheme,
  toggleTheme
} = useTheme(toast);

// Strictly isolated browser preview fixture (used ONLY when !window.electronAPI, e.g. Vite visual audit)
function createBrowserPreviewProjects() {
  return [
    {
      id: 'preview-web',
      name: 'open-easy-web',
      projectDir: '/workspace/open-easy-web',
      projectType: 'local',
      launchMode: 'local',
      devCommand: 'pnpm dev',
      detectedScripts: [
        { name: 'dev', command: 'pnpm dev', raw: 'vite --port 5173' },
        { name: 'build', command: 'pnpm build', raw: 'vite build' }
      ],
      hasCompose: false,
      composePath: '',
      tech: 'Vite',
      frontendPort: 5173,
      frontendUrl: 'http://localhost:5173',
      status: 'running',
      devPid: 48210,
      gitBranch: 'main',
      pinned: true,
      tags: ['前端'],
      scripts: []
    },
    {
      id: 'preview-api',
      name: 'saas-api-stack',
      projectDir: '/workspace/saas-api-stack',
      projectType: 'compose',
      launchMode: 'hybrid',
      devCommand: 'pnpm run start:dev',
      detectedScripts: [
        { name: 'start:dev', command: 'pnpm run start:dev', raw: 'nest start --watch' }
      ],
      hasCompose: true,
      composePath: '/workspace/saas-api-stack/docker-compose.yml',
      composeOverrides: ['docker-compose.dev.yml'],
      composeOverride: '',
      tech: 'NestJS',
      frontendPort: 3000,
      frontendUrl: 'http://localhost:3000',
      status: 'running',
      devPid: 48912,
      gitBranch: 'feat/billing',
      services: ['postgres', 'redis', 'api'],
      databases: [{ service: 'postgres', type: 'postgres', label: 'Postgres', port: 5432, uri: 'postgres://localhost:5432/app' }],
      pinned: false,
      tags: ['后端'],
      scripts: []
    },
    {
      id: 'preview-worker',
      name: 'billing-worker',
      projectDir: '/workspace/billing-worker',
      projectType: 'compose',
      launchMode: 'docker',
      devCommand: 'go run .',
      detectedScripts: [],
      hasCompose: true,
      composePath: '/workspace/billing-worker/docker-compose.yml',
      composeOverrides: [],
      composeOverride: '',
      hasBuild: true,
      sourceChanged: true,
      sourceChangedReason: '工作区存在未提交的代码改动',
      tech: 'Go',
      frontendPort: 8080,
      frontendUrl: 'http://localhost:8080',
      status: 'stopped',
      gitBranch: 'main',
      gitDirty: true,
      services: ['worker'],
      pinned: false,
      tags: [],
      scripts: []
    },
    {
      id: 'preview-docs',
      name: 'docs-portal',
      projectDir: '/workspace/docs-portal',
      projectType: 'compose',
      launchMode: 'docker-watch',
      devCommand: 'npm run dev',
      detectedScripts: [{ name: 'dev', command: 'npm run dev', raw: 'next dev' }],
      hasCompose: true,
      composePath: '/workspace/docs-portal/compose.yml',
      composeOverrides: ['compose.dev.yml'],
      composeOverride: 'compose.dev.yml',
      hasBuild: true,
      hasWatch: true,
      tech: 'Next.js',
      frontendPort: 3001,
      frontendUrl: 'http://localhost:3001',
      status: 'stopped',
      gitBranch: 'main',
      services: ['docs'],
      pinned: false,
      tags: [],
      scripts: []
    }
  ];
}

function createBrowserPreviewPortfolioItems() {
  return [
    {
      id: 'pf-preview-web',
      kind: 'service',
      linkedProjectId: 'preview-web',
      name: 'open-easy-web',
      description: '前端开发服务（与启动台联动）',
      tech: 'Vite',
      frontendPort: 5173,
      frontendUrl: 'http://localhost:5173',
      projectDir: '/workspace/open-easy-web',
      status: 'running',
      pinned: true,
      tags: ['前端']
    },
    {
      id: 'pf-preview-app',
      kind: 'app',
      name: 'OrbStack Desktop',
      description: 'macOS 原生容器与 Linux 桌面工具',
      tech: 'macOS App',
      appPath: '/Applications/OrbStack.app',
      status: 'idle',
      pinned: false,
      tags: ['软件']
    },
    {
      id: 'pf-preview-gh',
      kind: 'github',
      name: 'open-easy',
      description: 'macOS native project launcher & portfolio hub',
      tech: 'Vue',
      githubUrl: 'https://github.com/open-easy/open-easy',
      repoMeta: { fullName: 'open-easy/open-easy', language: 'Vue', stars: 128 },
      status: 'idle',
      pinned: false,
      tags: ['开源']
    }
  ];
}

function handleSettingsSaved(newSettings) {
  if (newSettings?.shortcutWarning) {
    toast('⚠️', newSettings.shortcutWarning);
  } else {
    toast('⚙️', '偏好设置已更新并生效');
  }
  if (newSettings?.themeMode) {
    handleThemeModeChange(newSettings.themeMode);
  }
  if (newSettings?.defaultSection === 'portfolio' || newSettings?.defaultSection === 'launcher') {
    activeSection.value = newSettings.defaultSection;
  }
  if (newSettings?.defaultView) {
    const normalized = newSettings.defaultView === 'bento' ? 'launchpad' : newSettings.defaultView;
    if (normalized !== 'ports') {
      lastLauncherView.value = normalized;
    }
    if (activeSection.value === 'launcher') {
      currentView.value = normalized;
    }
  }
  if (newSettings?.pollInterval) {
    currentPollInterval.value = newSettings.pollInterval;
  }
}

const activeSection = ref('launcher'); // 'launcher' | 'portfolio'
const currentView = ref('launchpad'); // 'launchpad' | 'list' | 'ports'
const lastLauncherView = ref('launchpad');
const savedPortfolioView = typeof localStorage !== 'undefined' ? localStorage.getItem('open-easy-portfolio-view') : '';
const portfolioViewMode = ref(savedPortfolioView === 'list' ? 'list' : 'launchpad');
watch(portfolioViewMode, (mode) => {
  try {
    localStorage.setItem('open-easy-portfolio-view', mode);
  } catch {}
});
const activeFilter = ref('all'); // 'all' | 'running' | 'pinned' | 'tag:xxx'
const focusedIndex = ref(0);
const keyboardNavActive = ref(false);

const portfolioItems = ref([]);
const selectedPortfolioId = ref(null);
const portfolioFocusPorts = ref(false);
const selectedPortfolioItem = computed(() => portfolioItems.value.find((p) => p.id === selectedPortfolioId.value) || null);
const showAddPortfolioModal = ref(false);
const addPortfolioInitialTab = ref('sync');
const startingPortfolioIds = ref(new Set());
const stoppingPortfolioIds = ref(new Set());

watch(activeSection, (sec) => {
  if (sec === 'portfolio') {
    refreshPortfolioItems();
  }
});

const headerSearchPlaceholder = computed(() => {
  if (activeSection.value === 'portfolio') return '搜索全部项目、软件、GitHub 或标签...';
  return currentView.value === 'ports' ? '搜索端口、进程名或 PID…' : '搜索项目、端口或标签...';
});

function handleHeaderAddProject() {
  if (activeSection.value === 'portfolio') {
    const hasUnsynced = projects.value.some((lp) => {
      return !portfolioItems.value.some((it) => {
        if (it.linkedProjectId && it.linkedProjectId === lp.id) return true;
        if ((it.kind || 'service') !== 'service') return false;
        if (lp.composePath && it.composePath && lp.composePath === it.composePath) return true;
        if (lp.projectDir && it.projectDir && lp.projectDir === it.projectDir) return true;
        return false;
      });
    });
    openPortfolioAddModal(hasUnsynced ? 'sync' : 'scan');
  } else {
    showSyncModal.value = true;
  }
}

const portCategory = ref('dev');

function openPortsView(category = 'dev') {
  portCategory.value = category;
  if (activeSection.value !== 'launcher' || currentView.value !== 'ports') searchQuery.value = '';
  if (currentView.value !== 'ports') {
    lastLauncherView.value = currentView.value;
  }
  activeSection.value = 'launcher';
  currentView.value = 'ports';
}

function setLauncherView(view) {
  currentView.value = view;
  lastLauncherView.value = view;
  if (window.electronAPI?.updateSettings) {
    window.electronAPI.updateSettings({ defaultView: view }).catch(() => {});
  }
}

const totalProjectsCount = computed(() => projects.value.length);
const runningCount = computed(() => projects.value.filter((p) => p.status === 'running').length);
const pinnedProjectsCount = computed(() => projects.value.filter((p) => p.pinned).length);

const usage = ref({});
const { jobs, visibleId, begin, progress, finish, dismiss, reconcile } = useLaunchFeedback();
const recoveringJobs = ref(new Set());
const LogsDrawer = defineAsyncComponent(() => import('./components/detail/LogsDrawer.vue'));
const logItem = ref(null);
const portfolioView = ref(null);
const envItem = ref(null);
const EnvEditorDrawer = defineAsyncComponent(() => import('./components/detail/EnvEditorDrawer.vue'));
function portfolioKey(item) {
  return projects.value.some(p => p.id === item.linkedProjectId) ? item.linkedProjectId : 'portfolio:' + item.id;
}

function decorate(p) {
  const key = p.portfolio ? portfolioKey(p) : p.id;
  const job = jobs.value[key];
  const status = job?.state === 'starting' ? 'starting' : p.status;
  const issue = p.configMissing || p.pathMissing ? '路径失效'
    : job?.state === 'failed' ? '启动失败'
    : status === 'stopped' && !p.portfolio && getProjectConflicts(p).length ? '端口占用' : '';
  return { ...p, key, status, issue, usage: usage.value[key] };
}

const launcherItems = computed(() => projects.value.map(decorate));
const catalog = computed(() => mergeProjects(projects.value, portfolioItems.value).map(decorate));
const recent = computed(() => catalog.value.filter(lastUse).sort((a,b) => lastUse(b) - lastUse(a)).slice(0,4));
function relativeTime(p) {
  const min = Math.floor((Date.now() - lastUse(p)) / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  if (min < 1440) return Math.floor(min / 60) + ' 小时前';
  return Math.floor(min / 1440) + ' 天前';
}

async function clearUsage() {
  try {
    await window.electronAPI?.clearUsage();
    usage.value = {};
  } catch (err) { toast('⚠️', err.message); }
}

watch(searchQuery, () => { focusedIndex.value = 0; });
function submitSearch() {
  if (!searchQuery.value.trim()) return;
  if (activeSection.value === 'portfolio') {
    const first = portfolioView.value?.firstResult;
    if (first) activateProject(catalog.value.find(p => p.key === portfolioKey(first)));
  } else if (currentView.value !== 'ports') activateProject(displayedProjects.value[0]);
}

function showDetails(p) {
  if (p.portfolio) openPortfolioDetail(p);
  else openDetail(p);
}

function showLogsFor(p) {
  if (p.portfolio) logItem.value = { ...p, id: p.key };
  else openDetail(p, 'logs');
}

function stopItem(p) {
  return p.portfolio ? handleStopPortfolioItem(p) : handleStopProject(p);
}

function activateProject(p) {
  if (!p) return;
  const id = p.key || p.id;
  switch (defaultAction(p)) {
    case 'detail': return showDetails(p);
    case 'web': return handleOpenBrowser(p.kind === 'github' ? p.githubUrl : p.frontendUrl, p);
    case 'app': return p.portfolio ? handleLaunchPortfolioApp(p) : handleStartProject(p);
    case 'start': return p.portfolio ? handleStartPortfolioItem(p) : handleStartProject(p);
    case 'progress':
      if (!jobs.value[id] && !p.waitingForReady) return showDetails(p);
      if (!jobs.value[id]) {
        begin(id, p);
        if (p.waitingForReady) finish(id, { success: true, ready: false });
      }
      visibleId.value = id;
      break;
    case 'diagnose':
      if (jobs.value[id]?.state !== 'failed') {
        begin(id, p);
        const missing = p.configMissing || p.pathMissing;
        if (!missing) {
          dismiss(id);
          return p.portfolio ? handleStartPortfolioItem(p) : handleStartProject(p);
        }
        finish(id, { error: missing ? '路径不存在' : '端口占用' }, missing ? null : getProjectConflicts(p)[0]);
      }
      visibleId.value = id;
  }
}

function completeLaunch(id, result) {
  if (!jobs.value[id]) return;
  if (result?.canceled) return dismiss(id);
  if (result?.usage) usage.value[id] = result.usage;
  if (result?.usageError) toast('⚠️', result.usageError);
  finish(id, result);
  if (!result?.success) {
    if (selectedProjectId.value === id) closeDetail();
    if (selectedPortfolioItem.value && portfolioKey(selectedPortfolioItem.value) === id) closePortfolioDetail();
  }
}

const conflictOwner = computed(() => {
  const job = jobs.value[visibleId.value];
  if (job?.problem?.kind !== 'port') return null;
  const target = projects.value.find(p => p.id === job.id);
  const conflict = job.conflict || (target ? getProjectConflicts(target)[0] : null);
  if (!conflict) return null;
  return projects.value.find(p => p.status === 'running' &&
    (conflict.pid && p.devPid === conflict.pid));
});

async function jobAction(action, { role, port, portRetryContext } = {}) {
  const job = jobs.value[visibleId.value];
  if (!job || recoveringJobs.value.has(job.id)) return;
  const p = catalog.value.find(item => item.key === job.id) || job.project;
  switch (action) {
    case 'switch-port':
    case 'switch-docker': {
      if (job.state !== 'failed') return;
      recoveringJobs.value.add(job.id);
      try {
        if (action === 'switch-docker') {
          if (job.problem?.kind === 'config' && (p.hasCompose || p.composePath)) return await handleStartInMode(p, 'docker');
          return;
        }
        const selected = portRoles.find(entry => entry.id === role);
        const newPort = parsePortDraft(port);
        if (job.problem?.kind !== 'port' || !selected || !newPort) return;
        const attemptedProject = { ...job.project, launchMode: job.options?.launchMode || job.project.launchMode };
        const target = resolvePortConflictTarget(attemptedProject, job.conflict, job.error);
        if (!target.ambiguous && role !== target.role) return;
        const chosen = resolvePortConflictTarget(attemptedProject, { ...job.conflict, role }, job.error);
        const occupied = portRetryOccupiedSet(projects.value, portfolioItems.value, conflicts.value, target.conflictPort, attemptedProject);
        if (!chosen.overridable || !chosen.currentPort || chosen.role !== role || chosen.currentPort === newPort || occupied.has(newPort)) return;
        const context = { targetMode: portLaunchMode(attemptedProject), role, expectedPort: chosen.currentPort };
        if (portRetryContext && Object.keys(context).some(key => context[key] !== portRetryContext[key])) {
          job.portSaveFailure = { success: false, code: 'PORT_RETRY_CONTEXT_MISMATCH', error: '启动目标已变化，请重新检查冲突' };
          return;
        }
        const save = p.portfolio ? handleUpdatePortfolioItem : handleUpdateConfig;
        job.portSaveFailure = null;
        const res = await save({ id: p.id, updates: { [selected.custom]: newPort, portRetryContext: context } });
        if (!res || res.success === false) {
          if (jobs.value[job.id] === job) job.portSaveFailure = res || { success: false, error: '保存端口失败' };
          return;
        }
        const latest = (p.portfolio ? portfolioItems.value : projects.value).find(item => item.id === p.id);
        if (latest?.[selected.custom] !== newPort) {
          toast('⚠️', '尚未读取到最新端口配置，请确认端口设置后重试');
          return;
        }
        // A dismissed/replaced job must not initiate a new launch after the save.
        if (jobs.value[job.id] !== job) return;
        return p.portfolio ? handleStartPortfolioItem(latest) : handleStartProject(latest, job.options);
      } finally {
        recoveringJobs.value.delete(job.id);
      }
    }
    case 'stop': return stopItem(p);
    case 'retry':
      if (!p.portfolio) return handleStartProject(p, job.options);
      return p.kind === 'app' ? handleLaunchPortfolioApp(p) : handleStartPortfolioItem(p);
    case 'owner': return openDetail(conflictOwner.value);
    case 'open-existing': return handleOpenBrowser(job.conflict.openUrl, p);
    case 'port-settings':
      visibleId.value = '';
      return p.portfolio ? openPortfolioDetail(p, 'ports') : openDetail(p, 'settings');
    case 'settings': return p.portfolio ? showDetails(p) : openDetail(p, 'config');
    case 'ports': visibleId.value = ''; return openPortsView('conflict');
    case 'path': return handleRelocateProject(p);
    case 'env':
      if (p.portfolio) envItem.value = p;
      else openDetail(p, 'env');
      return;
    case 'terminal': return handleOpenTerminal(p.projectDir || p.composePath);
    case 'docker':
      try {
        const res = await window.electronAPI.ensureOrbRunning();
        if (res?.error) toast('⚠️', res.error);
        await checkOrb(true);
      } catch (err) { toast('⚠️', err.message); }
  }
}

const baseFilterTabs = computed(() => [
  { id: 'all', label: '启动台', icon: LayoutGrid, count: totalProjectsCount.value },
  { id: 'running', label: '运行中', icon: CirclePlay, count: runningCount.value },
  { id: 'pinned', label: '已置顶', icon: Pin, count: pinnedProjectsCount.value },
  { id: 'issues', label: '需要处理', icon: CircleAlert, count: launcherItems.value.filter(p => p.issue).length }
]);

const workspaceTitle = computed(() => {
  if (activeSection.value === 'portfolio') return '全部项目';
  if (currentView.value === 'ports') return '端口管理';
  return baseFilterTabs.value.find(tab => tab.id === activeFilter.value)?.label || '启动台';
});

function isLauncherFilter(filter) {
  return activeSection.value === 'launcher' && currentView.value !== 'ports' && activeFilter.value === filter;
}

function openLauncherFilter(filter) {
  if (activeSection.value !== 'launcher' || currentView.value === 'ports') searchQuery.value = '';
  activeSection.value = 'launcher';
  if (currentView.value === 'ports') currentView.value = lastLauncherView.value;
  activeFilter.value = filter;
}

function openPortfolioView() {
  activeSection.value = 'portfolio';
}

const allUniqueTags = computed(() => {
  const set = new Set();
  projects.value.forEach((p) => {
    if (Array.isArray(p.tags)) {
      p.tags.forEach((t) => {
        if (t && typeof t === 'string' && t.trim()) {
          set.add(t.trim());
        }
      });
    }
  });
  return Array.from(set);
});

const displayedProjects = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  let list = launcherItems.value;
  if (activeFilter.value === 'issues') list = list.filter(p => p.issue);
  if (activeFilter.value === 'running') {
    list = list.filter((p) => p.status === 'running');
  } else if (activeFilter.value === 'pinned') {
    list = list.filter((p) => p.pinned);
  } else if (activeFilter.value.startsWith('tag:')) {
    const targetTag = activeFilter.value.slice(4);
    list = list.filter((p) => Array.isArray(p.tags) && p.tags.includes(targetTag));
  }

  if (q) return searchProjects(list, q);
  return [...list].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
});

function resetFilters() {
  searchQuery.value = '';
  activeFilter.value = 'all';
}

function getProjectConflicts(proj) {
  if (!proj || !conflicts.value || proj.status === 'running' || proj.status === 'starting') return [];
  const ports = bindingPorts(proj);
  const list = [];
  for (const port of ports) {
    const c = conflicts.value[port];
    if (c && c.occupied) {
      list.push({ port, ...c });
    }
  }
  return list;
}

const totalConflictsCount = computed(() => {
  let count = 0;
  for (const p of projects.value) {
    count += getProjectConflicts(p).length;
  }
  return count;
});

const contextMenu = ref({ visible: false, x: 0, y: 0, project: null });
const contextMenuConfirmRemove = ref(false);

function handleProjectContextMenu(event, project) {
  event.preventDefault();
  event.stopPropagation();
  closePortfolioContextMenu();
  contextMenuConfirmRemove.value = false;
  const menuWidth = 208;
  const menuHeight = 400;
  const x = Math.min(event.clientX, window.innerWidth - menuWidth - 10);
  const y = Math.min(event.clientY, window.innerHeight - menuHeight - 10);
  contextMenu.value = {
    visible: true,
    x: Math.max(10, x),
    y: Math.max(10, y),
    project
  };
}

function closeContextMenu() {
  contextMenu.value.visible = false;
  contextMenuConfirmRemove.value = false;
}

const portfolioContextMenu = ref({ visible: false, x: 0, y: 0, item: null });
const portfolioMenuConfirmRemove = ref(false);

function handlePortfolioContextMenu(event, item) {
  event.preventDefault();
  event.stopPropagation();
  closeContextMenu();
  portfolioMenuConfirmRemove.value = false;
  const menuWidth = 208;
  const menuHeight = 320;
  const x = Math.min(event.clientX, window.innerWidth - menuWidth - 10);
  const y = Math.min(event.clientY, window.innerHeight - menuHeight - 10);
  portfolioContextMenu.value = {
    visible: true,
    x: Math.max(10, x),
    y: Math.max(10, y),
    item
  };
}

function closePortfolioContextMenu() {
  portfolioContextMenu.value.visible = false;
  portfolioMenuConfirmRemove.value = false;
}

function closeAllContextMenus() {
  closeContextMenu();
  closePortfolioContextMenu();
}

function handlePortfolioContextRemoveClick(id) {
  if (!portfolioMenuConfirmRemove.value) {
    portfolioMenuConfirmRemove.value = true;
    return;
  }
  runPortfolioMenuAction(() => handleRemovePortfolioItem(id));
}

function runPortfolioMenuAction(action) {
  closePortfolioContextMenu();
  if (typeof action === 'function') action();
}

function handleContextRemoveClick(id) {
  if (!contextMenuConfirmRemove.value) {
    contextMenuConfirmRemove.value = true;
    return;
  }
  runMenuAction(() => handleRemoveProject(id));
}

function runMenuAction(action) {
  closeContextMenu();
  if (typeof action === 'function') action();
}

function toast(icon, msg, duration = 2400) {
  if (hudRef.value) {
    hudRef.value.show(icon, msg, duration);
  }
}

async function checkOrb(silent = false) {
  if (!window.electronAPI) {
    if (!silent) toast('🟢', 'OrbStack 预览模式');
    return;
  }
  const res = await window.electronAPI.checkOrbStatus();
  orbRunning.value = res.running;
  if (!silent) {
    toast(res.running ? '🟢' : '⚪', res.running ? 'Docker 引擎运行中' : 'Docker 引擎待机（启动容器项目时将自动唤醒）');
  }
}

let hasAnimatedEntrance = false;
let activeRefresh = null;
let refreshGeneration = 0;
let pendingRefreshOptions = null;
let lastStatsFetchAt = 0;

function refreshProjects(options = {}) {
  if (activeRefresh) {
    pendingRefreshOptions = {
      forceGit: Boolean(pendingRefreshOptions?.forceGit || options.forceGit),
      forceStats: Boolean(pendingRefreshOptions?.forceStats || options.forceStats),
      includePortfolio: Boolean(pendingRefreshOptions?.includePortfolio || options.includePortfolio)
    };
    return activeRefresh;
  }
  activeRefresh = (async () => {
    try {
      let next = options;
      while (next) {
        pendingRefreshOptions = null;
        await loadProjects(next);
        next = pendingRefreshOptions;
      }
    } finally {
      activeRefresh = null;
    }
  })();
  return activeRefresh;
}

async function loadProjects({ forceGit = false, forceStats = false, includePortfolio: both = false } = {}) {
  const myGen = ++refreshGeneration;
  try {
    if (!window.electronAPI) {
      if (projects.value.length === 0) {
        projects.value = createBrowserPreviewProjects();
        stats.value = { running: true, containerCount: 2, memoryMB: 340 };
      }
      return;
    }

    const includePortfolio = both || activeSection.value === 'portfolio' || Object.keys(jobs.value).some(id => id.startsWith('portfolio:'));
    const result = await window.electronAPI.listProjects({ forceGit, includePortfolio });
    const list = Array.isArray(result) ? result : result.projects;
    if (includePortfolio && myGen === refreshGeneration && Array.isArray(result.portfolio)) applyPortfolioList(result.portfolio);
    if (myGen === refreshGeneration) {
      projects.value = list.map((p) =>
        startingProjectIds.value.has(p.id) ? { ...p, status: 'starting' } : p
      );
      for (const p of projects.value) reconcile(p.id, p);
    }

    const standalone = portfolioItems.value.filter((item) => item.kind === 'service' && !list.some((p) => p.id === item.linkedProjectId));
    const portsToCheck = [...new Set([...list, ...standalone].filter((p) => p.status !== 'running').flatMap(bindingPorts))];

    if (window.electronAPI.checkPortsConflict) {
      const batchResults = await window.electronAPI.checkPortsConflict(portsToCheck, true);
      if (myGen === refreshGeneration) conflicts.value = batchResults || {};
    } else if (portsToCheck.length === 0 && myGen === refreshGeneration) {
      conflicts.value = {};
    }

    const now = Date.now();
    if (forceStats || now - lastStatsFetchAt >= 10000) {
      lastStatsFetchAt = now;
      const s = await window.electronAPI.getStats();
      stats.value = s;
      if (typeof s?.running === 'boolean') {
        orbRunning.value = s.running;
      }
    }
  } catch (err) {
    console.warn('[Open-Easy] refreshProjects error:', err);
  } finally {
    if (!hasAnimatedEntrance && projects.value.length > 0) {
      hasAnimatedEntrance = true;
      nextTick(() => {
        const rows = listContainerRef.value?.querySelectorAll('.project-row');
        if (rows && rows.length > 0) {
          staggerRows(rows, { from: 'up', distance: 8, gap: 36, maxTotal: 360, feel: 'glide' });
        }
      });
    }
  }
}

function applyPortfolioList(list) {
  portfolioItems.value = list.map((p) =>
    startingPortfolioIds.value.has(p.id) ? { ...p, status: 'starting' } : p
  );
  for (const p of portfolioItems.value) reconcile("portfolio:" + p.id, p);
}

async function refreshPortfolioItems() {
  try {
    if (!window.electronAPI?.listPortfolioItems) {
      if (portfolioItems.value.length === 0) {
        portfolioItems.value = createBrowserPreviewPortfolioItems();
      }
      return;
    }
    const generation = refreshGeneration;
    const list = await window.electronAPI.listPortfolioItems();
    if (generation === refreshGeneration && Array.isArray(list)) applyPortfolioList(list);
  } catch (err) {
    console.warn('[Open-Easy] refreshPortfolioItems error:', err);
  }
}

function openPortfolioAddModal(tab = 'sync') {
  addPortfolioInitialTab.value = tab || 'sync';
  showAddPortfolioModal.value = true;
}

function openPortfolioDetail(item, section) {
  portfolioFocusPorts.value = section === 'ports';
  selectedPortfolioId.value = item?.id || null;
}

function closePortfolioDetail() {
  selectedPortfolioId.value = null;
}

async function handleSyncLauncherToPortfolio() {
  if (!window.electronAPI?.syncLauncherToPortfolio) {
    toast('✨', '当前为预览模式');
    return;
  }
  const res = await window.electronAPI.syncLauncherToPortfolio();
  await refreshPortfolioItems();
  if (res?.success) {
    if (res.addedCount > 0) {
      toast('✨', `已同步 ${res.addedCount} 个新项目到「全部项目」`);
    } else {
      toast('✓', `启动台项目已全部同步并关联（共 ${res.linkedCount || 0} 个）`);
    }
  } else {
    toast('⚠️', res?.error || '同步失败');
  }
}

async function handlePortfolioAdded(info) {
  refreshGeneration++;
  await refreshProjects({ includePortfolio: true });
  if (info?.kind === 'scan') {
    toast('✨', `已批量导入 ${info.count || 0} 个项目`);
  } else if (info?.kind === 'sync') {
    toast('✨', `已同步 ${info.addedCount || 0} 个启动台项目`);
  } else if (info?.kind === 'app') {
    toast('✨', `已添加软件 [${info.item?.name || ''}]`);
  } else if (info?.kind === 'github') {
    toast('✨', `已收录 GitHub 仓库 [${info.item?.name || ''}]`);
  } else if (info?.name) {
    toast('✨', `已同步 [${info.name}]`);
  }
}

async function handleStartPortfolioItem(item) {
  if (!item) return;
  if (!window.electronAPI?.startPortfolioItem) {
    item.status = 'running';
    toast('✨', `已启动 [${item.name}]`);
    return;
  }
  const key = portfolioKey(item);
  if (key === item.linkedProjectId) return handleStartProject({ id: key });
  if (!begin(key, { ...item, portfolio: true })) return;
  const next = new Set(startingPortfolioIds.value);
  next.add(item.id);
  startingPortfolioIds.value = next;
  item.status = 'starting';
  try {
    const res = await window.electronAPI.startPortfolioItem(item.id);
    completeLaunch(key, res);
  } catch (err) {
    completeLaunch(key, { error: err.message });
  } finally {
    const cleaned = new Set(startingPortfolioIds.value);
    cleaned.delete(item.id);
    startingPortfolioIds.value = cleaned;
    await refreshProjects({ forceGit: true });
    if (activeSection.value !== 'portfolio') {
      await refreshPortfolioItems();
    }
  }
}

async function handleStopPortfolioItem(item) {
  if (!item || stoppingPortfolioIds.value.has(item.id)) return;
  if (!window.electronAPI?.stopPortfolioItem) {
    item.status = 'stopped';
    toast('⏹', `已停止 [${item.name}]`);
    return;
  }
  const next = new Set(stoppingPortfolioIds.value);
  next.add(item.id);
  stoppingPortfolioIds.value = next;
  try {
    const res = await window.electronAPI.stopPortfolioItem(item.id);
    if (res?.success === false) {
      toast('⚠️', `停止失败：${res.error || '未知错误'}`);
    } else {
      dismiss(portfolioKey(item));
      toast('⏹', `已停止 [${item.name}]`);
    }
  } finally {
    const cleaned = new Set(stoppingPortfolioIds.value);
    cleaned.delete(item.id);
    stoppingPortfolioIds.value = cleaned;
    await refreshProjects();
    if (activeSection.value !== 'portfolio') {
      await refreshPortfolioItems();
    }
  }
}

async function handleLaunchPortfolioApp(item) {
  if (!item) return;
  if (!window.electronAPI?.launchPortfolioApp) {
    toast('🚀', `正在打开 [${item.name}]`);
    return;
  }
  const key = portfolioKey(item);
  if (key === item.linkedProjectId) return handleStartProject({ id: key });
  if (!begin(key, { ...item, portfolio: true })) return;
  try {
    completeLaunch(key, await window.electronAPI.launchPortfolioApp(item.id));
  } catch (err) {
    completeLaunch(key, { error: err.message });
  }
  await refreshPortfolioItems();
}

async function handleUpdatePortfolioItem({ id, updates }) {
  const cleanUpdates = JSON.parse(JSON.stringify(updates || {}));
  const portUpdate = portConfigUpdates(cleanUpdates);
  try {
    if (window.electronAPI?.updatePortfolioItem) {
      const res = await window.electronAPI.updatePortfolioItem(id, cleanUpdates);
      if (!(res && res?.success !== false)) return configSaveFailure(res, portUpdate, '保存项目信息失败');
      refreshGeneration++;
      await refreshProjects({ includePortfolio: true });
      if (portUpdate) return reportPortSave(res, cleanUpdates);
    } else {
      if (portUpdate) return configSaveFailure(null, true, '请在桌面应用内保存端口配置');
      const target = portfolioItems.value.find((p) => p.id === id);
      if (target) Object.assign(target, cleanUpdates, { updatedAt: Date.now() });
    }
    toast('✨', '项目信息已更新');
    return true;
  } catch (err) {
    return configSaveFailure({ error: err.message }, portUpdate, '保存项目信息失败');
  }
}

async function handleRemovePortfolioItem(id) {
  const target = portfolioItems.value.find((p) => p.id === id);
  const name = target?.name || '项目';
  if (window.electronAPI?.removePortfolioItem) {
    try {
      const res = await window.electronAPI.removePortfolioItem(id);
      if (res?.success === false) {
        toast('❌', res.error || '移除项目失败');
        return;
      }
    } catch (err) {
      toast('❌', `移除项目失败：${err.message}`);
      return;
    }
    await refreshPortfolioItems();
  } else {
    portfolioItems.value = portfolioItems.value.filter((p) => p.id !== id);
  }
  closePortfolioDetail();
  toast('🗑️', `已从「全部项目」移除 [${name}]`);
}

async function handleTogglePortfolioPin(item) {
  const newPinned = !item.pinned;
  if (window.electronAPI?.updatePortfolioItem) {
    try {
      const res = await window.electronAPI.updatePortfolioItem(item.id, { pinned: newPinned });
      if (res?.success === false) {
        toast('❌', res.error || '保存置顶状态失败');
        return;
      }
    } catch (err) {
      toast('❌', `保存置顶状态失败：${err.message}`);
      return;
    }
  }
  item.pinned = newPinned;
  toast(newPinned ? '📌' : '📍', newPinned ? `已置顶 [${item.name}]` : `已取消置顶 [${item.name}]`);
}

function handleOpenInLauncher(linkedProjectId) {
  const proj = projects.value.find((p) => p.id === linkedProjectId);
  closePortfolioDetail();
  activeSection.value = 'launcher';
  if (currentView.value === 'ports') {
    currentView.value = lastLauncherView.value || 'launchpad';
  }
  if (proj) {
    openDetail(proj, 'run');
  }
}

async function handleAddPortfolioToLauncher(item) {
  if (!item?.id || !window.electronAPI?.addPortfolioItemToLauncher) return;
  const res = await window.electronAPI.addPortfolioItemToLauncher(item.id);
  if (res?.success) {
    await refreshProjects();
    if (activeSection.value !== 'portfolio') await refreshPortfolioItems();
    toast('🚀', res.alreadyLinked ? `[${item.name}] 已在启动台中` : `已将 [${item.name}] 加入启动台`);
  } else {
    toast('⚠️', res?.error || '加入启动台失败');
  }
}

function openDetail(project, tab = 'run', logService = '') {
  detailInitialTab.value = tab || 'run';
  detailLogService.value = logService || '';
  selectedProjectId.value = project?.id || null;
}

function closeDetail() {
  selectedProjectId.value = null;
  detailInitialTab.value = 'run';
  detailLogService.value = '';
}

async function handleStartProject(project, { build = false, launchMode = undefined } = {}) {
  const p = projects.value.find((item) => item.id === project.id);
  if (!p) return;

  if (!window.electronAPI) {
    p.status = 'running';
    toast('✨', `已启动 [${p.name}]`);
    return;
  }

  if (startingProjectIds.value.has(p.id) || stoppingProjectIds.value.has(p.id)) return;
  if (!begin(p.id, { ...p }, { build, launchMode })) return;
  const clearedErrors = { ...projectStartErrors.value };
  delete clearedErrors[p.id];
  projectStartErrors.value = clearedErrors;

  const nextStarting = new Set(startingProjectIds.value);
  nextStarting.add(p.id);
  startingProjectIds.value = nextStarting;
  p.status = 'starting';

  const mode = launchMode || p.launchMode || (p.composePath ? 'docker' : 'local');
  const stageDefault = build
    ? '正在构建最新镜像并启动...'
    : (mode === 'local' ? `正在启动 ${p.devCommand || 'Dev 服务'}...` : '正在启动服务...');
  projectProgressText.value = { ...projectProgressText.value, [p.id]: stageDefault };
  startingText.value = stageDefault;

  try {
    const startOpts = launchMode ? { build, launchMode } : { build };
    const result = await window.electronAPI.startProject(p.id, p.composePath || '', p.frontendUrl, startOpts);
    if (!jobs.value[p.id] || result?.canceled) return dismiss(p.id);
    // A poll may have replaced the row while the service was starting.
    refreshGeneration++;
    const current = projects.value.find(item => item.id === p.id) || p;
    completeLaunch(p.id, result);
    if (result.success) {
      current.status = 'running';
      current.waitingForReady = result.ready === false;
      if (result.detectedUrl) {
        current.observedUrl = result.detectedUrl;
      }
      if (mode === 'docker' || mode === 'hybrid') orbRunning.value = true;
    } else {
      current.status = 'stopped';
      projectStartErrors.value[p.id] = result.error || '未知错误';
    }
  } catch (err) {
    p.status = 'stopped';
    completeLaunch(p.id, { error: err.message });
  } finally {
    const cleaned = new Set(startingProjectIds.value);
    cleaned.delete(p.id);
    startingProjectIds.value = cleaned;
    const nextProgress = { ...projectProgressText.value };
    delete nextProgress[p.id];
    projectProgressText.value = nextProgress;
    await refreshProjects({ forceGit: true });
  }
}

function handleRebuildStart(project) {
  return handleStartProject(project, { build: true });
}

async function handleStopProject(project) {
  const p = projects.value.find((item) => item.id === project.id);
  if (!p || stoppingProjectIds.value.has(p.id)) return;
  if (!window.electronAPI) {
    p.status = 'stopped';
    dismiss(p.id);
    toast('⏹', `已停止 [${p.name}]`);
    return;
  }
  const nextStopping = new Set(stoppingProjectIds.value);
  nextStopping.add(p.id);
  stoppingProjectIds.value = nextStopping;
  toast('⏳', `正在停止 [${p.name}]...`);
  try {
    const res = await window.electronAPI.stopProject(p.id, p.composePath || '');
    await refreshProjects();
    if (res && res.success === false) {
      toast('⚠️', `停止失败：${res.error || '未知错误'}`);
      return;
    }
    dismiss(p.id);
    toast('⏹', `已停止 [${p.name}]`);
  } finally {
    const cleaned = new Set(stoppingProjectIds.value);
    cleaned.delete(p.id);
    stoppingProjectIds.value = cleaned;
  }
}

async function handleRestartProject(project) {
  const p = projects.value.find((item) => item.id === project.id);
  if (!p) return;
  if (!window.electronAPI) {
    toast('🔄', `已重启 [${p.name}]`);
    return;
  }

  if (!begin(p.id, { ...p })) return;
  const nextStarting = new Set(startingProjectIds.value);
  nextStarting.add(p.id);
  startingProjectIds.value = nextStarting;
  p.status = 'starting';
  projectProgressText.value = { ...projectProgressText.value, [p.id]: '正在重启...' };

  let stoppedForRestart = false;
  try {
    const res = await window.electronAPI.restartProject(p.id, p.composePath || '');
    stoppedForRestart = Boolean(res?.stoppedForRestart);
    if (stoppedForRestart) dismiss(p.id);
    else completeLaunch(p.id, res);
  } catch (err) {
    completeLaunch(p.id, { error: err.message });
  } finally {
    const cleaned = new Set(startingProjectIds.value);
    cleaned.delete(p.id);
    startingProjectIds.value = cleaned;
    const nextProgress = { ...projectProgressText.value };
    delete nextProgress[p.id];
    projectProgressText.value = nextProgress;
    if (!stoppedForRestart) await refreshProjects();
  }
  // Hand off only after restart cleanup; the new launch owns its own lock.
  if (stoppedForRestart) await handleStartProject(p);
}

async function handleSleepAll() {
  if (sleepingAll.value) return;
  const running = projects.value.filter((p) => p.status === 'running');
  if (!window.electronAPI && running.length === 0) {
    toast('⚪', '当前没有运行中的项目');
    return;
  }
  if (!window.electronAPI) {
    running.forEach((p) => {
      p.status = 'stopped';
    });
    toast('✨', `已停止 ${running.length} 个项目`);
    return;
  }
  sleepingAll.value = true;
  toast('⏳', '正在停止全部运行中的服务...');
  try {
    const res = await window.electronAPI.sleepAll();
    await refreshProjects();
    const { stoppedCount, failedCount } = res;
    if (failedCount) toast('⚠️', `已停止 ${stoppedCount} 个项目，${failedCount} 个停止失败`);
    else if (stoppedCount) toast('✨', `已停止 ${stoppedCount} 个项目`);
    else toast('⚪', '没有确认停止的项目');
  } catch (err) {
    toast('❌', `停止失败：${err.message}`);
  } finally {
    sleepingAll.value = false;
  }
}

function handleCleanCache() {
  showSettingsModal.value = false;
  showPruneModal.value = true;
}

async function handlePruned() {
  await refreshProjects({ forceStats: true });
}

async function handleOpenBrowser(url, project) {
  if (!url) return;
  if (window.electronAPI) {
    const res = await window.electronAPI.openUrl(url);
    if (res?.success === false) {
      toast('⚠️', res.error || '无法打开该链接');
    } else {
      if (project) {
        const key = project.key || (project.kind ? portfolioKey(project) : project.id);
        try { usage.value[key] = await window.electronAPI.recordOpen(key); }
        catch (err) { toast('⚠️', err.message); }
      }
      toast('🌐', `已在浏览器打开：${url}`);
    }
  } else {
    window.open(url, '_blank');
  }
}

function handleOpenEditor(targetPath, editor = undefined) {
  if (window.electronAPI && targetPath) {
    window.electronAPI.openInEditor(targetPath, editor);
    toast('✨', '已在代码编辑器中打开目录');
  }
}

function handleOpenTerminal(targetPath) {
  if (window.electronAPI && targetPath) {
    window.electronAPI.openInTerminal(targetPath);
    toast('⚡', '已在终端中打开目录');
  }
}

function handleShowFinder(targetPath) {
  if (window.electronAPI && targetPath) {
    window.electronAPI.showInFinder(targetPath);
  }
}

async function handleKillConflict(target) {
  if (!window.electronAPI) return;
  const res = await window.electronAPI.killPortProcess(target);
  if (res?.success) {
    toast('✨', res.message || '占用进程已终止，端口已释放');
    await refreshProjects();
  } else {
    toast('⚠️', '释放端口失败：' + (res?.message || '未知原因'));
  }
}

async function handleCardKillConflict(project) {
  const confs = getProjectConflicts(project);
  if (confs.length === 0) return;
  for (const c of confs) {
    await handleKillConflict({ pid: c.pid, port: c.port });
  }
}

async function handlePortsUpdated() {
  await refreshProjects();
}

// Port editors receive the full IPC diagnostics; existing non-port callers
// retain their boolean save contract.
function configSaveFailure(result, portUpdate, fallback) {
  toast('❌', portSaveError(result, fallback), result?.rollbackFailedFiles?.length ? 6500 : 4000);
  if (!portUpdate) return false;
  return { ...result, success: false, error: result?.error || fallback };
}

function reportPortSave(result, updates) {
  toast('✨', portSaveFeedback(result, updates), result?.proxySkippedReason ? 5500 : 3500);
  return { ...result, success: true };
}

async function saveProjectChanges(id, changes) {
  const updates = JSON.parse(JSON.stringify(changes));
  const portUpdate = portConfigUpdates(updates);
  try {
    if (window.electronAPI) {
      const res = await window.electronAPI.updateProject(id, updates);
      if (!(res && res.success !== false)) return configSaveFailure(res, portUpdate, '保存失败或项目已不存在');
      refreshGeneration++;
      await refreshProjects({ includePortfolio: true });
      if (portUpdate) return reportPortSave(res, updates);
    } else {
      if (portUpdate) return configSaveFailure(null, true, '请在桌面应用内保存端口配置');
      const target = projects.value.find((p) => p.id === id);
      if (target) Object.assign(target, updates);
    }
    return true;
  } catch (err) {
    return configSaveFailure({ error: err.message }, portUpdate, '保存失败');
  }
}

async function handleUpdateUrl({ id, url }) {
  if (await saveProjectChanges(id, { frontendUrl: url, frontendUrlSource: 'user' })) toast('✨', `访问地址已更新为 ${url}`);
}

async function handleUpdateIcon({ id, updates }) {
  if (!await saveProjectChanges(id, updates)) return;
  toast('✨', '项目图标已更新');
}

async function handleUpdateTags({ id, tags }) {
  if (await saveProjectChanges(id, { tags })) toast('✨', '标签已更新');
}

async function handleUpdateScripts({ id, scripts }) {
  if (await saveProjectChanges(id, { scripts: scripts || [] })) toast('✨', '快捷脚本已保存');
}

function handleToggleMode(project) {
  if (!project || !(project.hasCompose || project.composePath)) return;
  const cur = project.launchMode || (project.composePath ? 'docker' : 'local');
  const nextMode = (cur === 'local' || cur === 'hybrid') ? 'docker' : 'local';
  return handleUpdateConfig({ id: project.id, updates: { launchMode: nextMode } });
}

async function handleStartInMode(project, targetMode) {
  if (project?.portfolio) {
    if (!await handleUpdatePortfolioItem({ id: project.id, updates: { launchMode: targetMode } })) return;
    const current = portfolioItems.value.find(item => item.id === project.id);
    if (current?.launchMode === targetMode) return handleStartPortfolioItem(current);
    return;
  }
  const p = projects.value.find((item) => item.id === project?.id);
  if (!p || !targetMode) return;
  const prevMode = p.launchMode || (p.composePath ? 'docker' : 'local');
  if (prevMode !== targetMode) {
    refreshGeneration++;
    if (!await saveProjectChanges(p.id, { launchMode: targetMode })) return;
  }
  const current = projects.value.find((item) => item.id === p.id) || p;
  if (current.status === 'running') {
    return handleRestartProject(current);
  }
  return handleStartProject(current, { launchMode: targetMode });
}

async function handleUpdateConfig({ id, updates }) {
  const cleanUpdates = JSON.parse(JSON.stringify(updates || {}));
  refreshGeneration++;
  const target = projects.value.find((p) => p.id === id);
  const result = await saveProjectChanges(id, cleanUpdates);
  if (portConfigUpdates(cleanUpdates)) return result;
  if (!result) return false;
  if ('launchMode' in cleanUpdates) {
    const suffix = target?.status === 'running' ? '（重启后生效）' : '';
    const msg = cleanUpdates.launchMode === 'local'
      ? `已切换为开发模式${suffix}`
      : (cleanUpdates.launchMode === 'hybrid'
        ? `已开启容器依赖${suffix}`
        : `已切换为成品模式${suffix}`);
    toast('✨', msg);
  } else if ('name' in cleanUpdates) {
    toast('✏️', `项目名称已更新为 ${cleanUpdates.name}`);
  } else if ('description' in cleanUpdates) {
    toast('✏️', '项目说明已更新');
  } else if ('devCommand' in cleanUpdates) {
    toast('✨', '启动命令已保存');
  } else {
    toast('✨', '配置已保存');
  }
  return true;
}

async function handleRelocateProject(project) {
  if (!project || !window.electronAPI?.relocateProject) return;
  const res = await window.electronAPI.relocateProject(project.key || project.id);
  if (res?.canceled) return;
  if (res?.success) {
    dismiss(project.key || project.id);
    if (project.portfolio) await refreshPortfolioItems();
    toast('✨', `已重新定位 [${res.project?.name || project.name}]`);
    await refreshProjects({ forceGit: true });
  } else {
    toast('⚠️', res?.error || '重新定位失败');
  }
}

function handleCardDragStart(id) {
  draggingProjectId.value = id;
}

async function handleCardDragDrop(targetId) {
  const sourceId = draggingProjectId.value;
  draggingProjectId.value = null;
  if (!sourceId || !targetId || sourceId === targetId) return;

  const list = [...projects.value];
  const fromIdx = list.findIndex((p) => p.id === sourceId);
  const toIdx = list.findIndex((p) => p.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return;

  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  try {
    await window.electronAPI?.reorderProjects(list.map((p) => p.id));
    projects.value = list;
  } catch (err) {
    toast('❌', `排序保存失败：${err.message}`);
  }
}

function handleCommandExecute(action) {
  if (!action?.type) return;
  switch (action.type) {
    case 'activate':
      return activateProject(action.project);
    case 'details':
      return showDetails(action.project);
    case 'open-browser':
      if (action.project?.frontendUrl) handleOpenBrowser(action.project.frontendUrl);
      break;
    case 'start-project':
      if (action.project) handleStartProject(action.project);
      break;
    case 'rebuild-start':
      if (action.project) handleRebuildStart(action.project);
      break;
    case 'stop-project':
      if (action.project) stopItem(action.project);
      break;
    case 'restart-project':
      if (action.project) handleRestartProject(action.project);
      break;
    case 'open-detail':
      if (action.project) openDetail(action.project, 'run');
      break;
    case 'open-logs':
      if (action.project) showLogsFor(action.project);
      break;
    case 'open-editor':
      if (action.project) handleOpenEditor(action.project.projectDir || action.project.composePath);
      break;
    case 'open-terminal':
      if (action.project) handleOpenTerminal(action.project.projectDir || action.project.composePath);
      break;
    case 'sleep-all':
      handleSleepAll();
      break;
    case 'open-prune':
      showPruneModal.value = true;
      break;
    case 'open-sync':
      showSyncModal.value = true;
      break;
    case 'open-ports':
      openPortsView();
      break;
    case 'switch-portfolio':
      activeSection.value = 'portfolio';
      break;
    case 'switch-launcher':
      activeSection.value = 'launcher';
      if (currentView.value === 'ports') {
        currentView.value = lastLauncherView.value || 'launchpad';
      }
      break;
    case 'sync-launcher-portfolio':
      activeSection.value = 'portfolio';
      handleSyncLauncherToPortfolio();
      break;
    case 'launch-portfolio-app':
      if (action.item) handleLaunchPortfolioApp(action.item);
      break;
    case 'open-portfolio-url':
      if (action.url) handleOpenBrowser(action.url);
      break;
    case 'start-portfolio-item':
      if (action.item) handleStartPortfolioItem(action.item);
      break;
    case 'toggle-theme':
      toggleTheme();
      break;
    case 'open-settings':
      showSettingsModal.value = true;
      break;
  }
}

async function handleExportWorkspace() {
  if (!window.electronAPI?.exportWorkspace) return;
  const res = await window.electronAPI.exportWorkspace();
  if (res?.success) toast('📋', '工作台配置已导出');
  else if (res?.error) toast('⚠️', '导出失败：' + res.error);
}

async function handleImportWorkspace() {
  if (!window.electronAPI?.importWorkspace) return;
  const res = await window.electronAPI.importWorkspace();
  if (res?.success) {
    const pfText = res.portfolioCount > 0 ? `及 ${res.portfolioCount} 个全部项目` : '';
    toast('✨', `已导入 ${res.count} 个项目配置${pfText}`);
    await refreshProjects();
    if (activeSection.value !== 'portfolio') await refreshPortfolioItems();
  } else if (res?.error) {
    toast('⚠️', '导入失败：' + res.error);
  }
}

async function handleProjectImported(project) {
  await refreshProjects();
  showSyncModal.value = false;
  if (project) {
    toast('✨', `已添加 [${project.name}]`);
    const added = projects.value.find((p) => p.id === project.id || p.composePath === project.composePath);
    if (added) openDetail(added, 'run');
  } else {
    toast('✨', '已添加全部未导入项目');
  }
}

async function handleFinderImport() {
  if (!window.electronAPI) return;
  const res = await window.electronAPI.importProject();
  if (!res || res.canceled) return;
  if (res.error) {
    toast('⚠️', res.error, 3000);
    return;
  }
  toast('✨', `已导入 [${res.project.name}]`);
  await refreshProjects({ forceGit: true });
  const added = projects.value.find((p) => p.id === res.project.id);
  if (added) {
    showSyncModal.value = false;
    openDetail(added, 'run');
  }
}

// External Drag & Drop Project Import (strictly isolated from internal row reorder)
const isDragging = ref(false);
let dragCounter = 0;

function isExternalFileDrag(e) {
  if (draggingProjectId.value) return false;
  return Array.from(e.dataTransfer?.types || []).includes('Files');
}

function handleDragEnter(e) {
  if (!isExternalFileDrag(e)) return;
  e.preventDefault();
  dragCounter++;
  isDragging.value = true;
}

function handleDragOver(e) {
  if (!isExternalFileDrag(e)) return;
  e.preventDefault();
  isDragging.value = true;
}

function handleDragLeave(e) {
  if (!isDragging.value) return;
  e.preventDefault();
  dragCounter--;
  if (dragCounter <= 0) {
    isDragging.value = false;
    dragCounter = 0;
  }
}

async function handleDrop(e) {
  if (!isExternalFileDrag(e)) {
    isDragging.value = false;
    dragCounter = 0;
    draggingProjectId.value = null;
    return;
  }
  e.preventDefault();
  isDragging.value = false;
  dragCounter = 0;

  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;

  const item = files[0];
  const droppedPath = window.electronAPI?.getPathForFile
    ? window.electronAPI.getPathForFile(item)
    : item.path;
  if (!droppedPath || !window.electronAPI?.importProjectPath) return;

  try {
    if (activeSection.value === 'portfolio' && window.electronAPI?.addPortfolioItem) {
      if (droppedPath.replace(/\/+$/, '').toLowerCase().endsWith('.app') && window.electronAPI.inspectMacAppPath) {
        const appInfo = await window.electronAPI.inspectMacAppPath(droppedPath);
        if (appInfo?.error) {
          toast('⚠️', appInfo.error);
          return;
        }
        const addRes = await window.electronAPI.addPortfolioItem({
          kind: 'app',
          name: appInfo.name,
          appPath: appInfo.appPath,
          customIcon: appInfo.iconDataUrl || null,
          tech: 'macOS App',
          description: appInfo.appPath
        });
        if (!(addRes && addRes.success !== false)) throw new Error(addRes?.error || '添加软件失败');
        await refreshProjects({ includePortfolio: true });
        toast('✨', `已添加软件 [${addRes.item?.name || appInfo.name}]`);
        return;
      }

      if (window.electronAPI.inspectPortfolioDirectory) {
        const info = await window.electronAPI.inspectPortfolioDirectory(droppedPath);
        if (info?.error) {
          toast('⚠️', info.error);
          return;
        }
        const isApp = Boolean(info.desktopInfo?.isApp);
        const kind = isApp
          ? 'app'
          : (info.detected?.hasCompose || info.detected?.hasDevConfig ? 'service' : (info.githubUrl ? 'github' : 'service'));
        const addRes = await window.electronAPI.addPortfolioItem({
          kind,
          name: info.name,
          projectDir: info.dirPath,
          composePath: info.detected?.composePath || '',
          devCommand: kind === 'service' ? (info.detected?.devCommand || '') : '',
          appPath: info.desktopInfo?.appPath || '',
          launchCommand: kind === 'app' ? (info.desktopInfo?.launchCommand || info.detected?.devCommand || '') : '',
          githubUrl: info.githubUrl || '',
          tech: info.desktopInfo?.tech || info.detected?.tech || 'Docker',
          composeOverride: kind === 'service' ? (info.detected?.composeOverride || '') : ''
        });
        if (!(addRes && addRes.success !== false)) throw new Error(addRes?.error || '收录项目失败');
        await refreshProjects({ includePortfolio: true });
        toast('✨', `已收录到全部项目 [${addRes.item?.name || info.name}]`);
        return;
      }
    }

    const res = await window.electronAPI.importProjectPath(droppedPath);
    if (res?.success) {
      toast('✨', `成功导入 [${res.project.name}]`);
      await refreshProjects({ forceGit: true });
      const added = projects.value.find((p) => p.id === res.project.id);
      if (added) openDetail(added, 'run');
    } else {
      toast('⚠️', `导入失败：${res?.error || '无法识别项目目录'}`);
    }
  } catch (err) {
    toast('⚠️', `导入异常：${err.message}`);
  }
}

async function handleRemoveProject(id) {
  const p = projects.value.find((item) => item.id === id);
  const name = p?.name || '项目';
  if (window.electronAPI) {
    try {
      await window.electronAPI.removeProject(id);
    } catch (err) {
      toast('❌', `移除失败：${err.message}`);
      return;
    }
    await refreshProjects();
  } else {
    projects.value = projects.value.filter((item) => item.id !== id);
  }
  closeDetail();
  toast('🗑️', `已从工作台移除 [${name}]`);
}

async function handleTogglePin(project) {
  const newPinned = !project.pinned;
  if (!await saveProjectChanges(project.id, { pinned: newPinned })) return;
  toast(newPinned ? '📌' : '📍', newPinned ? `已置顶 [${project.name}]` : `已取消置顶 [${project.name}]`);
}

watch(
  () => displayedProjects.value.length,
  (len) => {
    if (len === 0) {
      focusedIndex.value = 0;
    } else if (focusedIndex.value >= len) {
      focusedIndex.value = len - 1;
    }
  }
);

watch(allUniqueTags, () => {
  if (activeFilter.value.startsWith('tag:')) {
    const targetTag = activeFilter.value.slice(4);
    if (!allUniqueTags.value.includes(targetTag)) {
      activeFilter.value = 'all';
    }
  }
});

const { handleKeyDown } = useKeyboardNav({
  contextMenu,
  closeContextMenu,
  closeDetail,
  portfolioContextMenu,
  closePortfolioContextMenu,
  closePortfolioDetail,
  showSettingsModal,
  showSyncModal,
  showAddPortfolioModal,
  showCommandPalette,
  showPruneModal,
  selectedProject,
  selectedProjectId,
  selectedPortfolio: selectedPortfolioItem,
  selectedPortfolioId,
  activeSection,
  headerRef,
  displayedProjects,
  launcherWidth: () => window.innerWidth - 176,
  currentView,
  previousView: lastLauncherView,
  focusedIndex,
  openDetail,
  activateProject,
  handleOpenBrowser,
  handleStartProject
});

async function onWindowFocus() {
  if (!window.electronAPI) return;
  await checkOrb(true);
  await refreshProjects({ forceGit: true, forceStats: true });
}

let pollTimer = null;
let unsubRefreshed = null;
let unsubOpenLogs = null;
let unsubProgress = null;

watch(focusedIndex, () => nextTick(() => document.querySelector('[data-focused="true"]')?.scrollIntoView({ block: 'nearest' })));

function handleGlobalKeyDown(e) {
  if (envItem.value) {
    if (e.key === 'Escape') envItem.value = null;
    return;
  }
  if (logItem.value) {
    if (e.key === 'Escape') logItem.value = null;
    return;
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    const tag = e.target?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !e.target?.isContentEditable) {
      keyboardNavActive.value = true;
    }
  } else if (e.key === 'Escape') {
    keyboardNavActive.value = false;
  }
  handleKeyDown(e);
}

function handleGlobalPointerDown() {
  if (keyboardNavActive.value) {
    keyboardNavActive.value = false;
  }
}

onMounted(async () => {
  initTheme();
  if (window.electronAPI?.onProjectProgress) {
    unsubProgress = window.electronAPI.onProjectProgress((payload) => {
      const targetId = payload?.projectId || payload?.id;
      if (!targetId || !payload?.message || payload.stage === 'done' || payload.stage === 'error') return;
      progress(targetId, payload.message);
      projectProgressText.value = { ...projectProgressText.value, [targetId]: payload.message };
      if (selectedProjectId.value === targetId) {
        startingText.value = payload.message;
      }
    });
  }

  window.addEventListener('keydown', handleGlobalKeyDown);
  window.addEventListener('pointerdown', handleGlobalPointerDown);
  window.addEventListener('click', closeAllContextMenus);

  if (window.electronAPI?.getUsage) usage.value = await window.electronAPI.getUsage().catch(() => ({}));
  await Promise.all([checkOrb(true), refreshProjects({ forceGit: true, forceStats: true })]);
  if (activeSection.value !== 'portfolio') await refreshPortfolioItems();

  window.addEventListener('focus', onWindowFocus);

  if (window.electronAPI?.getSettings) {
    try {
      const s = await window.electronAPI.getSettings();
      if (s) {
        if (s.themeMode && !localStorage.getItem('open-easy-theme-mode')) {
          themeMode.value = s.themeMode;
          applyTheme(computeIsDark(s.themeMode));
        }
        if (s.defaultSection === 'portfolio' || s.defaultSection === 'launcher') {
          activeSection.value = s.defaultSection;
        }
        if (s.defaultView) {
          const normalized = s.defaultView === 'bento' ? 'launchpad' : s.defaultView;
          currentView.value = normalized;
          if (normalized !== 'ports') {
            lastLauncherView.value = normalized;
          }
        }
        if (s.pollInterval) {
          currentPollInterval.value = s.pollInterval;
        }
      }
    } catch {}
  }

  if (window.electronAPI?.onProjectsRefreshed) {
    unsubRefreshed = window.electronAPI.onProjectsRefreshed(async () => {
      usage.value = await window.electronAPI.getUsage();
      refreshProjects();
    });
  }

  if (window.electronAPI?.onOpenProjectLogs) {
    unsubOpenLogs = window.electronAPI.onOpenProjectLogs((payload) => {
      const target = projects.value.find(
        (p) => p.id === payload?.projectId || (payload?.composePath && p.composePath === payload.composePath)
      );
      if (target) {
        activeSection.value = 'launcher';
        if (currentView.value === 'ports') currentView.value = lastLauncherView.value || 'launchpad';
        openDetail(target, 'logs', payload?.serviceName || '');
      }
    });
  }

  function scheduleNextPoll() {
    if (pollTimer) clearTimeout(pollTimer);
    if (!window.electronAPI) return;
    const hasStarting = projects.value.some((p) => p.status === 'starting') || startingPortfolioIds.value.size > 0;
    const delay = hasStarting ? 2000 : (currentPollInterval.value || 5000);
    pollTimer = setTimeout(async () => {
      if (document.visibilityState === 'visible' || Object.values(jobs.value).some(job => job.state === 'waiting')) {
        await refreshProjects();
      }
      scheduleNextPoll();
    }, delay);
  }
  scheduleNextPoll();
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeyDown);
  window.removeEventListener('pointerdown', handleGlobalPointerDown);
  window.removeEventListener('click', closeAllContextMenus);
  window.removeEventListener('focus', onWindowFocus);
  if (pollTimer) clearTimeout(pollTimer);
  if (unsubRefreshed) unsubRefreshed();
  if (unsubOpenLogs) unsubOpenLogs();
  if (unsubProgress) unsubProgress();
});
</script>

<style scoped>
.workspace-nav-button {
  @apply flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium cursor-pointer text-zinc-700 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5;
}
.workspace-nav-button[aria-current="page"] {
  @apply bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-semibold;
}
</style>
