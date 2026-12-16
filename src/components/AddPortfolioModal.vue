<template>
  <div
    class="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-center justify-center p-4 select-none window-no-drag"
    @click.self="$emit('close')"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="添加全部项目"
      class="oil-modal-card bg-white dark:bg-[#18181b] rounded-3xl shadow-[0_25px_80px_rgba(0,0,0,0.35)] dark:shadow-[0_25px_80px_rgba(0,0,0,0.8)] border border-zinc-200/90 dark:border-zinc-700/80 p-6 w-full max-w-[620px] max-h-[86vh] flex flex-col text-zinc-800 dark:text-zinc-100 relative"
    >
      <!-- Close Button -->
      <button
        @click="$emit('close')"
        class="oil-btn absolute top-4 right-4 text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 w-7 h-7 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        title="关闭 (Esc)"
      >
        <X :size="15" />
      </button>

      <!-- Header -->
      <div class="flex items-center gap-3 mb-4 pr-6 shrink-0">
        <div class="w-8 h-8 rounded-xl bg-zinc-900 dark:bg-emerald-600 text-white flex items-center justify-center shadow-md">
          <Layers :size="16" />
        </div>
        <div>
          <h2 class="text-base font-bold text-zinc-900 dark:text-zinc-100 leading-tight">添加项目到「全部项目」</h2>
          <p class="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">同步启动台、批量扫描本地目录、添加桌面软件或 GitHub 仓库</p>
        </div>
      </div>

      <!-- 4-Tab Bar -->
      <div class="grid grid-cols-4 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 text-xs mb-4 shrink-0">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          @click="activeTab = tab.id"
          :class="activeTab === tab.id
            ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 font-semibold shadow-xs'
            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
          class="oil-btn py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer truncate"
        >
          <component :is="tab.icon" :size="13" class="shrink-0" />
          <span class="truncate">{{ tab.label }}</span>
        </button>
      </div>

      <!-- Tab Body -->
      <div class="flex-1 overflow-y-auto min-h-0 pr-1">
        <!-- TAB 1: Sync Launcher Projects -->
        <div v-if="activeTab === 'sync'" class="space-y-3">
          <div class="flex items-center justify-between text-xs pb-2 border-b border-zinc-200/70 dark:border-zinc-800">
            <span class="text-zinc-600 dark:text-zinc-400">
              启动台共有 <b>{{ launcherProjects.length }}</b> 个可启动项目（{{ unsyncedLauncher.length }} 个未同步）
            </span>
            <button
              v-if="unsyncedLauncher.length > 0"
              @click="handleSyncAll"
              :disabled="busy"
              class="oil-btn px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-lg flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw :size="12" :class="{ 'animate-spin': busy }" />
              <span>一键全部同步 ({{ unsyncedLauncher.length }})</span>
            </button>
          </div>

          <div v-if="launcherProjects.length === 0" class="py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
            启动台中暂无项目，可以先切换回「启动台」添加，或直接用上方「批量扫描目录」。
          </div>

          <div v-else class="space-y-2">
            <div
              v-for="proj in launcherProjects"
              :key="proj.id"
              class="p-3 bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/60 dark:border-zinc-700/60 rounded-xl flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-3 min-w-0">
                <div
                  class="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 overflow-hidden"
                  :style="{ background: proj.customBgGradient || getTechGradient(proj.customTech || proj.tech) }"
                >
                  <img v-if="proj.customIcon" :src="proj.customIcon" alt="" class="w-full h-full object-cover" />
                  <span v-else-if="proj.customEmoji" class="text-lg">{{ proj.customEmoji }}</span>
                  <TechIcon v-else :name="proj.customTech || proj.tech" :size="20" />
                </div>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">{{ proj.name }}</span>
                    <span v-if="proj.frontendPort" class="text-[11px] font-mono text-zinc-500">:{{ proj.frontendPort }}</span>
                  </div>
                  <p class="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate">
                    {{ proj.projectDir || proj.composePath || proj.tech }}
                  </p>
                </div>
              </div>

              <span
                v-if="isLauncherSynced(proj)"
                class="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800 flex items-center gap-1 shrink-0"
              >
                <Check :size="12" />
                <span>已同步</span>
              </span>
              <button
                v-else
                @click="syncSingleLauncher(proj)"
                :disabled="busy"
                class="oil-btn px-3 py-1 bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white rounded-lg text-xs font-medium flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Plus :size="12" />
                <span>同步</span>
              </button>
            </div>
          </div>
        </div>

        <!-- TAB 2: Batch Directory Scan -->
        <div v-else-if="activeTab === 'scan'" class="space-y-3">
          <div class="flex items-center gap-2">
            <button
              @click="chooseAndScanDir"
              :disabled="scanning || busy"
              class="oil-btn flex-1 py-2.5 px-4 rounded-xl border-2 border-dashed border-emerald-500/50 hover:border-emerald-500 bg-emerald-50/50 hover:bg-emerald-50 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
            >
              <Loader2 v-if="scanning" :size="15" class="animate-spin" />
              <FolderSearch v-else :size="15" />
              <span>{{ scannedRoot ? `重新选择目录（当前：${scannedRoot}）` : '选择本地工作区目录一键扫描（如 ~/Documents）...' }}</span>
            </button>
          </div>

          <div v-if="scanCandidates.length > 0" class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div class="flex flex-wrap items-center gap-2">
                <input
                  v-model="scanFilter"
                  type="text"
                  placeholder="过滤扫描结果..."
                  class="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500 w-44"
                />
                <span class="text-zinc-500 dark:text-zinc-400">
                  发现 {{ scanCandidates.length }} 个，已选 {{ selectedScanCount }} 个
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-if="hasAvoidableConflict"
                  type="button"
                  :disabled="busy"
                  @click="avoidScanConflicts"
                  class="oil-btn px-2 py-1 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 text-[11px] font-semibold cursor-pointer"
                >一键避让重复端口</button>
                <button
                  :disabled="busy"
                  @click="selectAllScan(true)"
                  class="oil-btn px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] cursor-pointer"
                >
                  全选未收录
                </button>
                <button
                  :disabled="busy"
                  @click="selectAllScan(false)"
                  class="oil-btn px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] cursor-pointer"
                >
                  全不选
                </button>
              </div>
            </div>

            <p v-if="scanNotice" role="status" class="text-[11px] text-amber-800 dark:text-amber-300">{{ scanNotice }}</p>
            <div class="max-h-[260px] overflow-y-auto space-y-1.5 pr-1">
              <div
                v-for="cand in filteredScanCandidates"
                :key="cand.id"
                class="p-2.5 rounded-xl border border-zinc-200/70 dark:border-zinc-700/70 bg-zinc-50/80 dark:bg-zinc-800/50 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5"
              >
                <label class="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    v-model="cand.selected"
                    :disabled="busy"
                    class="rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">{{ cand.name }}</span>
                      <span class="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-700 text-[10px] font-mono">{{ cand.tech }}</span>
                      <span
                        v-if="cand.inLauncher"
                        class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px]"
                      >
                        启动台权威 · 只读
                      </span>
                      <span
                        v-if="cand.alreadyInPortfolio"
                        class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px]"
                      >
                        已收录
                      </span>
                    </div>
                    <p class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {{ cand.githubUrl || cand.projectDir || cand.appPath }}
                    </p>
                  </div>
                </label>

                <select
                  v-model="cand.kind"
                  :disabled="busy || cand.inLauncher"
                  class="px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[11px] outline-none shrink-0 cursor-pointer"
                >
                  <option value="service">可启动</option>
                  <option value="app">软件</option>
                  <option value="github">GitHub</option>
                </select>
                <div v-if="cand.kind === 'service'" class="col-span-2 grid grid-cols-2 gap-x-2.5 gap-y-1">
                  <label v-for="role in portRoles" :key="role.id" class="min-w-0 space-y-1 block">
                    <span class="flex items-center justify-between gap-1 text-[11px] text-zinc-700 dark:text-zinc-300">
                      {{ role.label }}
                    </span>
                    <input
                      :value="scanPortValue(cand, role)"
                      @input="cand.portDraft[role.id] = $event.target.value"
                      :readonly="cand.inLauncher"
                      :disabled="busy"
                      :title="scanAuthority(cand).portSources?.[role.id] || ''"
                      :aria-invalid="invalidScanPort(cand, role) || Boolean(scanConflictText(cand, role))"
                      inputmode="numeric"
                      placeholder="自动"
                      spellcheck="false"
                      class="w-full px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 border text-xs font-mono outline-none focus:ring-1 focus:ring-emerald-500 read-only:bg-zinc-100 dark:read-only:bg-zinc-800"
                      :class="invalidScanPort(cand, role) || scanConflictText(cand, role) || scanPorts.byId.get(cand.id)?.samePortConflict ? 'border-amber-500 dark:border-amber-400' : 'border-zinc-200 dark:border-zinc-700'"
                    />
                    <span v-if="invalidScanPort(cand, role)" class="block text-[11px] text-amber-800 dark:text-amber-300">{{ invalidPortMessage }}</span>
                    <span v-if="scanConflictText(cand, role)" class="block break-words text-[11px] text-amber-800 dark:text-amber-300">{{ scanConflictText(cand, role) }}</span>
                  </label>
                  <p v-if="scanPorts.byId.get(cand.id)?.samePortConflict" class="col-span-2 text-[11px] text-amber-800 dark:text-amber-300">本项目前后端端口重复</p>
                </div>
              </div>
            </div>

            <div class="flex justify-end pt-1">
              <button
                @click="importScannedSelected"
                :disabled="selectedScanCount === 0 || busy"
                class="oil-btn px-4 py-2 rounded-xl bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
              >
                <Plus :size="13" />
                <span>批量导入已选 ({{ selectedScanCount }})</span>
              </button>
            </div>
          </div>

          <div
            v-else-if="scannedRoot && !scanning"
            class="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400"
          >
            在 {{ scannedRoot }} 下未扫描到常见代码项目或 .app 应用
          </div>
        </div>

        <!-- TAB 3: Add Desktop Software / macOS .app -->
        <div v-else-if="activeTab === 'app'" class="space-y-3">
          <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 text-xs">
            <button
              @click="appSubMode = 'bundle'"
              :class="appSubMode === 'bundle' ? 'bg-white dark:bg-zinc-700 font-semibold text-zinc-900 dark:text-zinc-100 shadow-xs' : 'text-zinc-600 dark:text-zinc-400'"
              class="oil-btn py-1.5 rounded-lg cursor-pointer"
            >
              选择本机 .app 软件
            </button>
            <button
              @click="appSubMode = 'dev'"
              :class="appSubMode === 'dev' ? 'bg-white dark:bg-zinc-700 font-semibold text-zinc-900 dark:text-zinc-100 shadow-xs' : 'text-zinc-600 dark:text-zinc-400'"
              class="oil-btn py-1.5 rounded-lg cursor-pointer"
            >
              本地软件开发项目
            </button>
          </div>

          <div class="flex items-center gap-3">
            <button
              v-if="appSubMode === 'bundle'"
              @click="pickMacAppBundle"
              class="oil-btn flex-1 py-2.5 px-4 rounded-xl border-2 border-dashed border-indigo-500/50 hover:border-indigo-500 bg-indigo-50/40 hover:bg-indigo-50 dark:bg-indigo-950/20 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <AppWindow :size="15" />
              <span>{{ appForm.appPath ? `已选：${appForm.appPath}` : '从「应用程序」选择 .app（自动提取图标）...' }}</span>
            </button>
            <button
              v-else
              @click="pickAppDevDirectory"
              class="oil-btn flex-1 py-2.5 px-4 rounded-xl border-2 border-dashed border-indigo-500/50 hover:border-indigo-500 bg-indigo-50/40 hover:bg-indigo-50 dark:bg-indigo-950/20 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <FolderOpen :size="15" />
              <span>{{ appForm.projectDir ? `目录：${appForm.projectDir}` : '选择本地桌面软件项目源码目录...' }}</span>
            </button>
          </div>

          <div class="flex items-start gap-3 p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/70">
            <div
              @click="openIconPicker('app')"
              class="w-12 h-12 flex items-center justify-center text-white shrink-0 relative group cursor-pointer"
              :class="isAppFormNativeIcon ? '' : 'squircle icon-gloss-light overflow-hidden'"
              :style="{ background: appFormDisplayGradient }"
              title="点击自定义图标"
            >
              <img
                v-if="appForm.customIcon"
                :src="appForm.customIcon"
                alt=""
                class="w-full h-full select-none pointer-events-none"
                :class="isAppFormNativeIcon ? 'object-contain scale-[1.18]' : 'object-cover'"
              />
              <span v-else-if="appForm.customEmoji" class="text-2xl select-none">
                {{ appForm.customEmoji }}
              </span>
              <TechIcon v-else :name="appForm.customTech || appForm.tech || 'macOS App'" :size="24" />
              <div class="absolute inset-0 rounded-xl bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                <Camera :size="14" />
              </div>
            </div>

            <div class="flex-1 space-y-2.5">
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">软件名称 *</label>
                  <input
                    v-model="appForm.name"
                    type="text"
                    placeholder="如 OrbStack / Raycast"
                    class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">技术栈 / 分类</label>
                  <input
                    v-model="appForm.tech"
                    type="text"
                    placeholder="macOS App / Electron / Tauri"
                    class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label class="block text-[11px] font-medium text-zinc-500 mb-1">简介说明</label>
                <input
                  v-model="appForm.description"
                  type="text"
                  placeholder="一句话说明用途..."
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                />
              </div>

              <div v-if="appSubMode === 'dev'" class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">启动命令 (可选)</label>
                  <input
                    v-model="appForm.launchCommand"
                    type="text"
                    placeholder="如 npm run dev / cargo tauri dev"
                    class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">关联 .app 产物 (可选)</label>
                  <div class="flex gap-1">
                    <input
                      v-model="appForm.appPath"
                      type="text"
                      placeholder="/Applications/MyApp.app"
                      class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
                    />
                    <button
                      @click="pickMacAppBundle"
                      class="oil-btn px-2 py-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-700 text-[11px] shrink-0 cursor-pointer"
                    >
                      选择
                    </button>
                  </div>
                </div>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">源码目录 (可选)</label>
                  <div class="flex gap-1">
                    <input
                      v-model="appForm.projectDir"
                      type="text"
                      placeholder="/Users/.../my-app"
                      class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
                    />
                    <button
                      v-if="appSubMode === 'bundle'"
                      @click="pickAppDevDirectory"
                      class="oil-btn px-2 py-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-700 text-[11px] shrink-0 cursor-pointer"
                    >
                      选目录
                    </button>
                  </div>
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-zinc-500 mb-1">GitHub 仓库 (可选)</label>
                  <input
                    v-model="appForm.githubUrl"
                    type="text"
                    placeholder="https://github.com/owner/repo"
                    class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>
          </div>

          <div class="flex justify-end">
            <button
              @click="submitApp"
              :disabled="!appForm.name.trim() || (!appForm.appPath.trim() && !appForm.projectDir.trim() && !appForm.launchCommand.trim()) || busy"
              class="oil-btn px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
            >
              <Plus :size="13" />
              <span>添加到全部项目</span>
            </button>
          </div>
        </div>

        <!-- TAB 4: Add GitHub Repository -->
        <div v-else class="space-y-3">
          <div class="flex items-center gap-2">
            <input
              v-model="githubInput"
              @keydown.enter="parseAndFetchGitHub"
              type="text"
              placeholder="粘贴 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）"
              class="flex-1 px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
            />
            <button
              @click="parseAndFetchGitHub"
              :disabled="!githubInput.trim() || fetchingGh"
              class="oil-btn px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Loader2 v-if="fetchingGh" :size="13" class="animate-spin" />
              <Search v-else :size="13" />
              <span>解析仓库</span>
            </button>
          </div>

          <p v-if="ghError" class="text-xs text-rose-600 dark:text-rose-400 px-1">
            {{ ghError }}
          </p>

          <div
            v-if="ghWarning"
            class="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-200"
          >
            {{ ghWarning }}
          </div>

          <div
            v-if="ghForm.githubUrl"
            class="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/70 dark:border-zinc-700/70 space-y-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <div
                  @click="openIconPicker('github')"
                  class="w-10 h-10 squircle icon-gloss-light flex items-center justify-center text-white shrink-0 relative group cursor-pointer overflow-hidden"
                  :style="{ background: ghFormDisplayGradient }"
                  title="点击自定义图标"
                >
                  <img
                    v-if="ghForm.customIcon"
                    :src="ghForm.customIcon"
                    alt=""
                    class="w-full h-full object-cover select-none pointer-events-none"
                  />
                  <span v-else-if="ghForm.customEmoji" class="text-xl select-none">
                    {{ ghForm.customEmoji }}
                  </span>
                  <TechIcon v-else :name="ghForm.customTech || ghForm.tech || 'GitHub'" :size="20" />
                  <div class="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                    <Camera :size="13" />
                  </div>
                </div>
                <div class="min-w-0">
                  <div class="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">{{ ghForm.repoMeta?.fullName || ghForm.name }}</div>
                  <div class="text-[11px] text-zinc-500 font-mono truncate">
                    {{ ghForm.githubUrl }}
                    <template v-if="ghForm.repoMeta?.stars > 0"> · ★ {{ ghForm.repoMeta.stars }}</template>
                  </div>
                </div>
              </div>
              <button
                type="button"
                @click="openIconPicker('github')"
                class="oil-btn px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:border-emerald-500/60 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Camera :size="12" />
                <span>自定义图标</span>
              </button>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] font-medium text-zinc-500 mb-1">显示名称 *</label>
                <input
                  v-model="ghForm.name"
                  type="text"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-zinc-500 mb-1">主要语言 / 图标预设</label>
                <input
                  v-model="ghForm.tech"
                  type="text"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label class="block text-[11px] font-medium text-zinc-500 mb-1">仓库简介</label>
              <input
                v-model="ghForm.description"
                type="text"
                placeholder="仓库描述或备注..."
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] font-medium text-zinc-500 mb-1">项目主页 (可选)</label>
                <input
                  v-model="ghForm.homepageUrl"
                  type="text"
                  placeholder="https://..."
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-zinc-500 mb-1">标签 (逗号分隔，可选)</label>
                <input
                  v-model="ghTagsText"
                  type="text"
                  placeholder="如 开源, 工具"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div class="flex justify-end pt-1">
              <button
                @click="submitGitHub"
                :disabled="!ghForm.name.trim() || busy"
                class="oil-btn px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                <Plus :size="13" />
                <span>添加到全部项目</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="mt-4 pt-3 border-t border-zinc-200/60 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
        <span>提示：新收录的项目可在「全部项目」中随时编辑分类或自定义图标</span>
        <span>Esc 关闭</span>
      </div>
    </div>

    <IconPickerModal
      v-if="iconPickerTarget"
      :project="iconPickerProject"
      @close="iconPickerTarget = null"
      @save="handleIconPickerSave"
    />
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import {
  X,
  Layers,
  RefreshCw,
  FolderSearch,
  AppWindow,
  GitBranch,
  Check,
  Plus,
  Loader2,
  FolderOpen,
  Search,
  Camera
} from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import IconPickerModal from './IconPickerModal.vue';
import { getTechGradient } from '../utils/techPresets.js';
import { autoResolveBatchPortConflicts, findProjectIdentity } from '../../shared/portConflictPlanner.js';
import { importScanSelection, invalidPortMessage, parsePortDraft, planScanPortConflicts, portRoles } from '../utils/portConfiguration.js';

const props = defineProps({
  initialTab: { type: String, default: 'sync' },
  launcherProjects: { type: Array, default: () => [] },
  existingItems: { type: Array, default: () => [] }
});

const emit = defineEmits(['close', 'added', 'sync-launcher', 'notify']);

const tabs = [
  { id: 'sync', label: '同步启动台', icon: RefreshCw },
  { id: 'scan', label: '批量扫描', icon: FolderSearch },
  { id: 'app', label: '添加软件', icon: AppWindow },
  { id: 'github', label: 'GitHub 仓库', icon: GitBranch }
];

const activeTab = ref(props.initialTab || 'sync');
watch(
  () => props.initialTab,
  (val) => {
    if (val) activeTab.value = val;
  }
);

const busy = ref(false);

// --- Tab 1: Sync Launcher ---
function isLauncherSynced(proj) {
  const items = props.existingItems.filter((item) => item.linkedProjectId === proj.id || (item.kind || 'service') === 'service');
  return Boolean(findProjectIdentity(items, proj, { linkedId: proj.id }));
}

const unsyncedLauncher = computed(() => props.launcherProjects.filter((p) => !isLauncherSynced(p)));

async function handleSyncAll() {
  if (!window.electronAPI?.syncLauncherToPortfolio) return;
  busy.value = true;
  try {
    const res = await window.electronAPI.syncLauncherToPortfolio();
    if (!(res && res.success !== false)) throw new Error(res?.error || '同步启动台失败');
    emit('added', { kind: 'sync', addedCount: res.addedCount });
    emit('close');
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err.message });
  } finally {
    busy.value = false;
  }
}

async function syncSingleLauncher(proj) {
  if (!window.electronAPI?.addPortfolioItem) return;
  busy.value = true;
  try {
    const res = await window.electronAPI.addPortfolioItem({
      kind: 'service',
      linkedProjectId: proj.id,
      name: proj.name,
      description: proj.description || '',
      tech: proj.tech || 'Docker',
      customTech: proj.customTech || null,
      customIcon: proj.customIcon || null,
      customEmoji: proj.customEmoji || null,
      customBgGradient: proj.customBgGradient || null,
      tags: Array.isArray(proj.tags) ? [...proj.tags] : [],
      projectDir: proj.projectDir || '',
      composePath: proj.composePath || '',
      devCommand: proj.devCommand || ''
    });
    // The link mirrors both port roles from the authoritative Launcher record.
    if (!(res && res.success !== false)) throw new Error(res?.error || '同步项目失败');
    emit('added', { kind: 'sync-single', name: proj.name });
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err.message });
  } finally {
    busy.value = false;
  }
}

// --- Tab 2: Batch Directory Scan ---
const scanning = ref(false);
const scannedRoot = ref('');
const scanCandidates = ref([]);
const scanFilter = ref('');
const scanNotice = ref('');

const scanPorts = computed(() => planScanPortConflicts(scanCandidates.value, props.launcherProjects, props.existingItems));
const hasAvoidableConflict = computed(() => [...scanPorts.value.byId.values()].some((conflicts) => conflicts.resolvable));

function scanAuthority(cand) {
  return cand.inLauncher ? props.launcherProjects.find((p) => p.id === cand.linkedProjectId) || cand : cand;
}

function scanPortValue(cand, role) {
  const source = scanAuthority(cand);
  return (cand.inLauncher ? undefined : cand.portDraft[role.id]) ?? source[role.port] ?? source[role.detected] ?? '';
}

function invalidScanPort(cand, role) {
  return !cand.inLauncher && Object.hasOwn(cand.portDraft, role.id) && parsePortDraft(cand.portDraft[role.id]) === undefined;
}

function scanConflictText(cand, role) {
  const owners = scanPorts.value.byId.get(cand.id)?.[`${role.id}Conflicts`] || [];
  const names = [...new Set(owners.map((owner) => owner.name || '其他项目'))];
  return names.length ? `与 ${names.join('、')} 重复` : '';
}

function avoidScanConflicts() {
  const { planned, existing } = scanPorts.value;
  if (scanCandidates.value.some((cand) => cand.selected && cand.kind === 'service' && portRoles.some((role) => invalidScanPort(cand, role)))) {
    scanNotice.value = invalidPortMessage;
    return;
  }
  const updated = planned.map((item) => ({ ...item }));
  const { resolvedCount, unresolvedIds } = autoResolveBatchPortConflicts(updated, existing);
  const original = new Map(planned.map((item) => [item.id, item]));
  const byId = new Map(updated.map((item) => [item.id, item]));
  for (const cand of scanCandidates.value) {
    const after = byId.get(cand.id);
    if (!after) continue;
    for (const role of portRoles) {
      if (after[role.custom] !== original.get(cand.id)[role.custom]) cand.portDraft[role.id] = String(after[role.custom]);
    }
  }
  const remaining = [...scanPorts.value.byId.values()].some((conflicts) => conflicts.hasConflict);
  scanNotice.value = `已推荐 ${resolvedCount} 个端口${unresolvedIds.length || remaining ? '；固定端口、启动台权威端口或无可分配端口的冲突仍需处理' : ''}。`;
}

const filteredScanCandidates = computed(() => {
  const q = scanFilter.value.trim().toLowerCase();
  if (!q) return scanCandidates.value;
  return scanCandidates.value.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      (c.tech || '').toLowerCase().includes(q) ||
      (c.githubUrl || '').toLowerCase().includes(q)
  );
});

const selectedScanCount = computed(() => scanCandidates.value.filter((c) => c.selected).length);

async function chooseAndScanDir() {
  if (!window.electronAPI?.pickPortfolioDirectory || !window.electronAPI?.scanPortfolioDirectory) {
    emit('notify', { icon: '⚠️', msg: '当前预览模式不支持本地目录扫描' });
    return;
  }
  const picked = await window.electronAPI.pickPortfolioDirectory();
  if (!picked || picked.canceled || !picked.dirPath) return;

  scanning.value = true;
  scanNotice.value = '';
  try {
    const res = await window.electronAPI.scanPortfolioDirectory(picked.dirPath);
    if (!res || res.success === false) throw new Error(res?.error || '扫描失败');
    scannedRoot.value = picked.dirPath;
    const list = Array.isArray(res.candidates) ? res.candidates : [];
    scanCandidates.value = list.map((c) => ({ ...c, portDraft: {}, selected: !c.alreadyInPortfolio }));
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err.message });
  } finally {
    scanning.value = false;
  }
}

function selectAllScan(onlyUnadded) {
  scanCandidates.value.forEach((c) => {
    c.selected = onlyUnadded ? !c.alreadyInPortfolio : false;
  });
}

async function importScannedSelected() {
  if (!window.electronAPI?.addPortfolioItemsBatch) return;
  const chosen = scanCandidates.value.filter((c) => c.selected);
  if (chosen.length === 0) return;

  busy.value = true;
  try {
    const res = await importScanSelection((items) => window.electronAPI.addPortfolioItemsBatch(items), chosen);
    emit('added', { kind: 'scan', count: res.addedCount ?? chosen.length });
    emit('close');
  } catch (err) {
    scanNotice.value = err.message || '批量导入失败';
    emit('notify', { icon: '⚠️', msg: scanNotice.value });
  } finally {
    busy.value = false;
  }
}

// --- Tab 3: Desktop App ---
const appSubMode = ref('bundle');
const lastAutoAppName = ref('');
const lastAutoAppDesc = ref('');
const appForm = ref({
  name: '',
  tech: 'macOS App',
  description: '',
  appPath: '',
  projectDir: '',
  launchCommand: '',
  githubUrl: '',
  customIcon: null,
  customEmoji: null,
  customTech: null,
  customBgGradient: null
});

const isAppFormNativeIcon = computed(() => Boolean(appForm.value.customIcon) && !appForm.value.customBgGradient);
const appFormDisplayGradient = computed(() => {
  if (appForm.value.customBgGradient) return appForm.value.customBgGradient;
  if (isAppFormNativeIcon.value) return 'transparent';
  return getTechGradient(appForm.value.customTech || appForm.value.tech || 'macOS App');
});

async function pickMacAppBundle() {
  if (!window.electronAPI?.pickMacApp) {
    emit('notify', { icon: '⚠️', msg: '当前预览模式不支持选择 .app' });
    return;
  }
  const res = await window.electronAPI.pickMacApp();
  if (!res || res.canceled) return;
  if (res.error) {
    emit('notify', { icon: '⚠️', msg: res.error });
    return;
  }
  appForm.value.appPath = res.appPath || '';
  if (!appForm.value.name || appForm.value.name === lastAutoAppName.value) {
    appForm.value.name = res.name || '';
    lastAutoAppName.value = appForm.value.name;
  }
  if (res.iconDataUrl) {
    appForm.value.customIcon = res.iconDataUrl;
    appForm.value.customEmoji = null;
    appForm.value.customTech = null;
    appForm.value.customBgGradient = null;
  }
  if (!appForm.value.description || appForm.value.description === lastAutoAppDesc.value) {
    appForm.value.description = res.appPath || '';
    lastAutoAppDesc.value = appForm.value.description;
  }
}

async function pickAppDevDirectory() {
  if (!window.electronAPI?.pickPortfolioDirectory) {
    emit('notify', { icon: '⚠️', msg: '当前预览模式不支持选择目录' });
    return;
  }
  const res = await window.electronAPI.pickPortfolioDirectory();
  if (!res || res.canceled || !res.dirPath) return;

  const prevDir = appForm.value.projectDir;
  appForm.value.projectDir = res.dirPath;
  const dirName = res.dirPath.split('/').filter(Boolean).pop() || '';
  if (!appForm.value.name || appForm.value.name === lastAutoAppName.value) {
    appForm.value.name = dirName;
    lastAutoAppName.value = dirName;
  }
  if (res.desktopInfo?.appPath && (!appForm.value.appPath || prevDir !== res.dirPath)) {
    appForm.value.appPath = res.desktopInfo.appPath;
    if (window.electronAPI?.inspectMacAppPath) {
      const iconInfo = await window.electronAPI.inspectMacAppPath(res.desktopInfo.appPath);
      if (iconInfo?.iconDataUrl) {
        appForm.value.customIcon = iconInfo.iconDataUrl;
        appForm.value.customEmoji = null;
        appForm.value.customTech = null;
        appForm.value.customBgGradient = null;
      }
    }
  }
  if (res.desktopInfo?.tech) {
    appForm.value.tech = res.desktopInfo.tech;
  } else if (res.detected?.tech) {
    appForm.value.tech = res.detected.tech;
  }
  if (res.desktopInfo?.launchCommand || res.detected?.devCommand) {
    appForm.value.launchCommand = res.desktopInfo?.launchCommand || res.detected?.devCommand || '';
  }
  if (res.githubUrl && (!appForm.value.githubUrl || prevDir !== res.dirPath)) {
    appForm.value.githubUrl = res.githubUrl;
  }
}

async function submitApp() {
  if (!window.electronAPI?.addPortfolioItem) return;
  busy.value = true;
  try {
    const res = await window.electronAPI.addPortfolioItem({
      kind: 'app',
      name: appForm.value.name.trim(),
      tech: appForm.value.tech.trim() || 'macOS App',
      description: appForm.value.description.trim(),
      appPath: appForm.value.appPath.trim(),
      projectDir: appForm.value.projectDir.trim(),
      launchCommand: appForm.value.launchCommand.trim(),
      githubUrl: appForm.value.githubUrl.trim(),
      customIcon: appForm.value.customIcon || null,
      customEmoji: appForm.value.customEmoji || null,
      customTech: appForm.value.customTech || null,
      customBgGradient: appForm.value.customBgGradient || null
    });
    if (res?.success) {
      emit('added', { kind: 'app', item: res.item });
      emit('close');
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '添加失败' });
    }
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err?.message || '添加失败' });
  } finally {
    busy.value = false;
  }
}

// --- Tab 4: GitHub Repo ---
const githubInput = ref('');
const lastParsedInput = ref('');
const fetchingGh = ref(false);
const ghError = ref('');
const ghWarning = ref('');
const ghTagsText = ref('');
const ghForm = ref({
  name: '',
  description: '',
  githubUrl: '',
  homepageUrl: '',
  tech: 'GitHub',
  repoMeta: null,
  customIcon: null,
  customEmoji: null,
  customTech: null,
  customBgGradient: null
});

const ghFormDisplayGradient = computed(() => {
  if (ghForm.value.customBgGradient) return ghForm.value.customBgGradient;
  return getTechGradient(ghForm.value.customTech || ghForm.value.tech || 'GitHub');
});

const iconPickerTarget = ref(null);
const iconPickerProject = computed(() => {
  if (iconPickerTarget.value === 'github') {
    return {
      name: ghForm.value.name || 'GitHub 仓库',
      tech: ghForm.value.tech || 'GitHub',
      customIcon: ghForm.value.customIcon,
      customEmoji: ghForm.value.customEmoji,
      customTech: ghForm.value.customTech,
      customBgGradient: ghForm.value.customBgGradient
    };
  }
  return {
    name: appForm.value.name || '桌面软件',
    tech: appForm.value.tech || 'macOS App',
    customIcon: appForm.value.customIcon,
    customEmoji: appForm.value.customEmoji,
    customTech: appForm.value.customTech,
    customBgGradient: appForm.value.customBgGradient
  };
});

function openIconPicker(target) {
  iconPickerTarget.value = target;
}

function handleIconPickerSave(payload) {
  const targetRef = iconPickerTarget.value === 'github' ? ghForm : appForm;
  targetRef.value.customIcon = payload?.customIcon || null;
  targetRef.value.customEmoji = payload?.customEmoji || null;
  targetRef.value.customTech = payload?.customTech || null;
  targetRef.value.customBgGradient = payload?.customBgGradient || null;
  iconPickerTarget.value = null;
}

watch(githubInput, (val) => {
  if (val.trim() !== lastParsedInput.value) {
    ghError.value = '';
    ghWarning.value = '';
    if (ghForm.value.githubUrl) {
      ghForm.value.githubUrl = '';
    }
  }
});

async function parseAndFetchGitHub() {
  const trimmed = githubInput.value.trim();
  if (!trimmed) return;
  ghError.value = '';
  ghWarning.value = '';
  if (!window.electronAPI?.fetchGitHubRepo) {
    emit('notify', { icon: '⚠️', msg: '当前预览模式不支持解析 GitHub 仓库' });
    return;
  }
  fetchingGh.value = true;
  try {
    const res = await window.electronAPI.fetchGitHubRepo(trimmed);
    if (!res?.ok) {
      ghError.value = res?.error || '无法识别的 GitHub 仓库地址';
      return;
    }
    lastParsedInput.value = trimmed;
    if (res.fallback && res.warning) {
      ghWarning.value = res.warning;
    }
    ghForm.value = {
      name: res.data.name || '',
      description: res.data.description || '',
      githubUrl: res.data.githubUrl || '',
      homepageUrl: res.data.homepageUrl || '',
      tech: res.data.tech || 'GitHub',
      repoMeta: res.data.repoMeta || null,
      readme: '',
      readmeSource: '',
      readmeFetchedAt: null,
      customIcon: null,
      customEmoji: null,
      customTech: null,
      customBgGradient: null
    };
    // Pre-fetch README in background so detail modal opens instantaneously
    if (window.electronAPI?.fetchGitHubReadme && res.data.githubUrl) {
      const targetUrl = res.data.githubUrl;
      window.electronAPI
        .fetchGitHubReadme({
          url: targetUrl,
          defaultBranch: res.data.repoMeta?.defaultBranch || ''
        })
        .then((readmeRes) => {
          if (readmeRes?.ok && readmeRes.content && ghForm.value.githubUrl === targetUrl) {
            ghForm.value.readme = readmeRes.content;
            ghForm.value.readmeSource = readmeRes.source || 'github';
            ghForm.value.readmeFetchedAt = readmeRes.fetchedAt || Date.now();
          }
        })
        .catch(() => {});
    }
  } finally {
    fetchingGh.value = false;
  }
}

async function submitGitHub() {
  if (!window.electronAPI?.addPortfolioItem || !ghForm.value.githubUrl) return;
  busy.value = true;
  try {
    const tags = ghTagsText.value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await window.electronAPI.addPortfolioItem({
      kind: 'github',
      name: ghForm.value.name.trim(),
      description: ghForm.value.description.trim(),
      githubUrl: ghForm.value.githubUrl.trim(),
      homepageUrl: ghForm.value.homepageUrl.trim(),
      tech: ghForm.value.tech.trim() || 'GitHub',
      repoMeta: ghForm.value.repoMeta ? JSON.parse(JSON.stringify(ghForm.value.repoMeta)) : null,
      readme: ghForm.value.readme || '',
      readmeSource: ghForm.value.readmeSource || '',
      readmeFetchedAt: ghForm.value.readmeFetchedAt || null,
      tags,
      customIcon: ghForm.value.customIcon || null,
      customEmoji: ghForm.value.customEmoji || null,
      customTech: ghForm.value.customTech || null,
      customBgGradient: ghForm.value.customBgGradient || null
    });
    if (res?.success) {
      emit('added', { kind: 'github', item: res.item });
      emit('close');
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '添加失败' });
    }
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err?.message || '添加失败' });
  } finally {
    busy.value = false;
  }
}
</script>
