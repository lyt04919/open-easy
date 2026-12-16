<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-md window-no-drag"
    @click.self="handleClose"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="工作台偏好设置"
      class="oil-modal-card w-full max-w-[740px] h-[min(580px,86vh)] bg-white/95 dark:bg-[#18181b]/95 backdrop-blur-2xl rounded-3xl border border-white/60 dark:border-white/10 shadow-[0_25px_80px_rgba(0,0,0,0.35)] dark:shadow-[0_25px_80px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col relative text-zinc-800 dark:text-zinc-100"
    >
      <!-- Specular Top Rim Light -->
      <div class="absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-zinc-200 dark:via-white/20 to-transparent pointer-events-none rounded-t-3xl"></div>

      <!-- Header -->
      <div class="h-[54px] px-6 py-2.5 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between shrink-0">
        <div class="flex items-center space-x-3">
          <div class="w-7 h-7 rounded-lg bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 flex items-center justify-center shadow-xs">
            <Settings class="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 class="font-bold text-xs leading-tight text-zinc-900 dark:text-zinc-100">工作台偏好设置</h3>
            <p class="text-[11px] text-zinc-500 dark:text-zinc-400">定制启动工作区、外观主题、开发工具链、引擎自动化与本地缓存</p>
          </div>
        </div>
        <button
          @click="handleClose"
          class="oil-btn w-7 h-7 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-500 hover:text-zinc-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
          title="关闭 (Esc)"
          aria-label="关闭设置"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>

      <!-- Split Layout Body -->
      <div class="flex-1 flex overflow-hidden min-h-0">
        <!-- Left Sidebar Navigation -->
        <aside class="w-44 border-r border-zinc-200/80 dark:border-zinc-800 p-2.5 flex flex-col justify-between shrink-0 bg-zinc-50/50 dark:bg-zinc-950/40 select-none">
          <nav class="space-y-1">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              @click="activeTab = tab.id"
              :class="activeTab === tab.id
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold shadow-xs border border-zinc-200/80 dark:border-zinc-700'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 border border-transparent'"
              class="w-full px-3 py-2 rounded-xl text-xs flex items-center space-x-2.5 oil-btn text-left cursor-pointer"
            >
              <component :is="tab.icon" class="w-3.5 h-3.5 shrink-0" />
              <span class="truncate">{{ tab.label }}</span>
            </button>
          </nav>

          <!-- App Version Footnote -->
          <div class="px-2 py-1.5 border-t border-zinc-200/60 dark:border-zinc-800/80 text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
            <span class="font-mono">Open-Easy</span>
            <span class="font-mono text-zinc-600 dark:text-zinc-300 font-medium">v{{ appVersion }}</span>
          </div>
        </aside>

        <!-- Right Content Area -->
        <main class="flex-1 overflow-y-auto px-5 py-3.5 space-y-4">
          <!-- 1. 常规与外观 -->
          <div v-if="activeTab === 'general'" class="space-y-4">
            <div class="space-y-2">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">空间外观主题</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">选择应用视觉模式，支持暖色沙丘明亮与高对比深色曜石</p>
              </div>

              <div class="grid grid-cols-3 gap-2.5">
                <button
                  v-for="theme in themeOptions"
                  :key="theme.id"
                  @click="selectTheme(theme.id)"
                  :class="settings.themeMode === theme.id
                    ? 'border-emerald-500/80 bg-emerald-50/50 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-3 rounded-2xl border flex flex-col items-center justify-center space-y-1.5 oil-btn cursor-pointer text-center relative"
                >
                  <component :is="theme.icon" class="w-5 h-5" />
                  <span class="text-xs font-medium">{{ theme.name }}</span>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-tight">{{ theme.desc }}</span>
                  <span
                    v-if="settings.themeMode === theme.id"
                    class="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-500 led-green-light"
                  ></span>
                </button>
              </div>
            </div>

            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">启动默认板块</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">每次打开 Open-Easy 时默认进入的主工作区</p>
              </div>

              <div class="grid grid-cols-2 gap-2.5">
                <button
                  v-for="sec in sectionOptions"
                  :key="sec.id"
                  @click="settings.defaultSection = sec.id"
                  :class="settings.defaultSection === sec.id
                    ? 'border-emerald-500/80 bg-emerald-50/50 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-3 rounded-2xl border flex items-start space-x-2.5 oil-btn cursor-pointer text-left relative"
                >
                  <component :is="sec.icon" class="w-4 h-4 mt-0.5 shrink-0" />
                  <div class="min-w-0 pr-3">
                    <div class="text-xs font-medium">{{ sec.name }}</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5">{{ sec.desc }}</div>
                  </div>
                  <span
                    v-if="settings.defaultSection === sec.id"
                    class="absolute top-2.5 right-2.5 w-1.5 h-1.5 rounded-full bg-emerald-500 led-green-light"
                  ></span>
                </button>
              </div>
            </div>

            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">启动台默认视图</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">进入「启动台」时默认呈现的布局模式</p>
              </div>

              <div class="grid grid-cols-3 gap-2.5">
                <button
                  v-for="view in viewOptions"
                  :key="view.id"
                  @click="settings.defaultView = view.id"
                  :class="settings.defaultView === view.id
                    ? 'border-emerald-500/80 bg-emerald-50/50 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-3 rounded-2xl border flex flex-col items-center justify-center space-y-1.5 oil-btn cursor-pointer text-center relative"
                >
                  <component :is="view.icon" class="w-5 h-5" />
                  <span class="text-xs font-medium">{{ view.name }}</span>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-tight">{{ view.desc }}</span>
                  <span
                    v-if="settings.defaultView === view.id"
                    class="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-500 led-green-light"
                  ></span>
                </button>
              </div>
            </div>
          </div>

          <!-- 2. 开发工具链 -->
          <div v-else-if="activeTab === 'toolchain'" class="space-y-4">
            <div class="space-y-2">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">默认代码编辑器 (IDE)</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">右键菜单与详情面板中一键拉起项目的首选开发工具（自动检测本机安装状态）</p>
              </div>

              <div class="grid grid-cols-3 gap-2">
                <button
                  v-for="ed in editorOptions"
                  :key="ed.id"
                  @click="settings.preferredEditor = ed.id"
                  :class="settings.preferredEditor === ed.id
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border-transparent shadow-xs font-semibold'
                    : 'bg-zinc-50/80 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/60 hover:bg-zinc-100 dark:hover:bg-zinc-800/90'"
                  class="px-2.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between oil-btn cursor-pointer"
                >
                  <span class="flex items-center space-x-1.5 truncate">
                    <Code2 class="w-3.5 h-3.5 shrink-0" />
                    <span class="truncate">{{ ed.name }}</span>
                  </span>
                  <span
                    v-if="detectedTools.editors?.[ed.id]"
                    class="text-[11px] leading-none px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold shrink-0"
                    title="已在本机检测到该编辑器"
                  >
                    已装
                  </span>
                </button>
              </div>
            </div>

            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">默认终端模拟器 (Terminal)</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">调用打开终端、容器 Exec 与数据库 Shell 时调起的终端程序</p>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <button
                  v-for="term in terminalOptions"
                  :key="term.id"
                  @click="settings.preferredTerminal = term.id"
                  :class="settings.preferredTerminal === term.id
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border-transparent shadow-xs font-semibold'
                    : 'bg-zinc-50/80 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/60 hover:bg-zinc-100 dark:hover:bg-zinc-800/90'"
                  class="px-3 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between oil-btn cursor-pointer"
                >
                  <span class="flex items-center space-x-2">
                    <Terminal class="w-3.5 h-3.5 shrink-0" />
                    <span>{{ term.name }}</span>
                  </span>
                  <span
                    v-if="detectedTools.terminals?.[term.id]"
                    class="text-[11px] leading-none px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold"
                  >
                    已装
                  </span>
                </button>
              </div>
            </div>

            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">容器终端交互 Shell</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">一键 Exec 容器时优先进入的命令行环境（不支持时自动回退 sh）</p>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <button
                  @click="settings.preferredShell = 'sh'"
                  :class="settings.preferredShell === 'sh'
                    ? 'border-emerald-500/80 bg-emerald-50/40 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-2.5 rounded-xl border text-left flex flex-col space-y-1 oil-btn cursor-pointer"
                >
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-mono font-bold">/bin/sh</span>
                    <span class="text-[11px] leading-none px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-200">默认推荐</span>
                  </div>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400">兼容所有精简基础镜像 (Alpine / Busybox)</span>
                </button>

                <button
                  @click="settings.preferredShell = 'bash'"
                  :class="settings.preferredShell === 'bash'
                    ? 'border-emerald-500/80 bg-emerald-50/40 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-2.5 rounded-xl border text-left flex flex-col space-y-1 oil-btn cursor-pointer"
                >
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-mono font-bold">/bin/bash</span>
                    <span class="text-[11px] leading-none px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-medium">功能完整</span>
                  </div>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400">支持历史命令高亮与高级快捷键补全</span>
                </button>
              </div>
            </div>
          </div>

          <!-- 3. 工作流与引擎 -->
          <div v-else-if="activeTab === 'workflow'" class="space-y-3.5">
            <div class="space-y-2">
              <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">运行与监控</h4>
              <div
                v-for="toggleItem in runtimeWorkflowToggles"
                :key="toggleItem.key"
                class="flex items-center justify-between p-2.5 rounded-2xl bg-zinc-50/80 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60"
              >
                <div class="flex flex-col pr-4">
                  <span class="text-xs font-bold text-zinc-800 dark:text-zinc-200">{{ toggleItem.title }}</span>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{{ toggleItem.desc }}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="Boolean(settings[toggleItem.key])"
                  :aria-label="toggleItem.title"
                  @click="settings[toggleItem.key] = !settings[toggleItem.key]"
                  :class="settings[toggleItem.key] ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'"
                  class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out"
                >
                  <span
                    :class="settings[toggleItem.key] ? 'translate-x-4' : 'translate-x-0'"
                    class="pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out"
                  />
                </button>
              </div>
            </div>

            <!-- Poll Interval -->
            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <div>
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">容器状态同步与探活频率</h4>
                <p class="text-[11px] text-zinc-500 dark:text-zinc-400">后台自动检测端口占用、健康检查与容器运行状态的轮询周期</p>
              </div>

              <div class="grid grid-cols-3 gap-2">
                <button
                  v-for="p in pollOptions"
                  :key="p.value"
                  @click="settings.pollInterval = p.value"
                  :class="settings.pollInterval === p.value
                    ? 'border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/40 text-zinc-900 dark:text-zinc-100 ring-2 ring-emerald-500/20 font-semibold shadow-xs'
                    : 'border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/70 dark:bg-zinc-800/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/90 text-zinc-600 dark:text-zinc-300'"
                  class="p-2 rounded-xl border text-center oil-btn cursor-pointer flex flex-col items-center justify-center space-y-0.5"
                >
                  <span class="text-xs font-bold font-mono">{{ p.label }}</span>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400">{{ p.desc }}</span>
                </button>
              </div>
            </div>

            <div class="space-y-2 pt-3 border-t border-zinc-200/80 dark:border-zinc-800">
              <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">系统集成</h4>
              <div
                v-for="toggleItem in systemWorkflowToggles"
                :key="toggleItem.key"
                class="flex items-center justify-between p-2.5 rounded-2xl bg-zinc-50/80 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60"
              >
                <div class="flex flex-col pr-4">
                  <span class="text-xs font-bold text-zinc-800 dark:text-zinc-200">{{ toggleItem.title }}</span>
                  <span class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{{ toggleItem.desc }}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="Boolean(settings[toggleItem.key])"
                  :aria-label="toggleItem.title"
                  @click="settings[toggleItem.key] = !settings[toggleItem.key]"
                  :class="settings[toggleItem.key] ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'"
                  class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out"
                >
                  <span
                    :class="settings[toggleItem.key] ? 'translate-x-4' : 'translate-x-0'"
                    class="pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out"
                  />
                </button>
              </div>
            </div>

            <!-- Quick Engine Maintenance Actions -->
            <div class="p-3 bg-zinc-50/80 dark:bg-zinc-800/50 rounded-2xl border border-zinc-200/70 dark:border-zinc-700/60 flex items-center justify-between text-xs">
              <div class="flex items-center space-x-2.5">
                <Trash2 class="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <div>
                  <div class="font-bold text-zinc-800 dark:text-zinc-200">引擎维护与全部停止</div>
                  <div class="text-[11px] text-zinc-500 dark:text-zinc-400">随时停止全部服务与容器，或清理 Docker 悬空缓存</div>
                </div>
              </div>
              <div class="flex items-center space-x-1.5">
                <button
                  @click="$emit('sleep-all')"
                  class="oil-btn px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-600 text-[11px] font-medium cursor-pointer text-zinc-700 dark:text-zinc-200"
                >
                  全部停止
                </button>
                <button
                  @click="$emit('clean-cache')"
                  class="oil-btn px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-600 text-[11px] font-medium cursor-pointer text-zinc-700 dark:text-zinc-200"
                >
                  清理缓存
                </button>
              </div>
            </div>
          </div>

          <!-- 4. 数据与快捷键 -->
          <div v-else-if="activeTab === 'data'" class="space-y-4">
            <div class="space-y-2">
              <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">工作台配置备份与恢复</h4>
              <p class="text-[11px] text-zinc-500 dark:text-zinc-400">将启动台与全部项目清单、自定义图标、项目介绍及偏好设置导出为 JSON 备份或迁移恢复</p>

              <div class="grid grid-cols-2 gap-2 pt-1">
                <button
                  @click="$emit('export-config')"
                  class="p-2.5 rounded-xl border border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/80 dark:bg-zinc-800/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/90 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center space-x-2 oil-btn cursor-pointer shadow-2xs"
                >
                  <Upload class="w-3.5 h-3.5" />
                  <span>导出配置备份 (JSON)</span>
                </button>
                <button
                  @click="$emit('import-config')"
                  class="p-2.5 rounded-xl border border-zinc-200/80 dark:border-zinc-700/60 bg-zinc-50/80 dark:bg-zinc-800/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/90 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center space-x-2 oil-btn cursor-pointer shadow-2xs"
                >
                  <Download class="w-3.5 h-3.5" />
                  <span>导入恢复配置 (JSON)</span>
                </button>
              </div>
            </div>

            <div class="p-3 bg-zinc-50/80 dark:bg-zinc-800/50 rounded-2xl border border-zinc-200/70 dark:border-zinc-700/60 space-y-2.5 text-xs">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center space-x-2 min-w-0">
                  <FolderOpen class="w-4 h-4 text-zinc-500 shrink-0" />
                  <div class="min-w-0">
                    <div class="font-bold text-zinc-800 dark:text-zinc-200">本地存储与缓存概览</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate" :title="storageSummary.configPath || '~/.open-easy/config.json'">
                      {{ storageSummary.configPath || '~/.open-easy/config.json' }}
                    </div>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    @click="clearReadmeCache"
                    :disabled="storageSummary.cachedReadmeCount === 0 || clearingReadmes"
                    class="oil-btn px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-600 text-[11px] font-medium cursor-pointer text-zinc-700 dark:text-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="仅清理自动拉取的网络 README 缓存，保留手动编写的项目介绍"
                  >
                    {{ clearingReadmes ? '清理中...' : '清理网络 README 缓存' }}
                  </button>
                  <button
                    @click="openConfigFolder"
                    class="oil-btn px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-700/80 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-600 text-[11px] font-medium cursor-pointer text-zinc-700 dark:text-zinc-200"
                  >
                    在访达中显示
                  </button>
                </div>
              </div>

              <div class="flex flex-wrap gap-1.5">
                <span class="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-700/70 text-[11px] text-zinc-600 dark:text-zinc-300 font-mono">
                  启动台 {{ storageSummary.launcherCount }}
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-700/70 text-[11px] text-zinc-600 dark:text-zinc-300 font-mono">
                  全部项目 {{ storageSummary.portfolioCount }}
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-700/70 text-[11px] text-zinc-600 dark:text-zinc-300 font-mono">
                  图标缓存 {{ storageSummary.iconCount }} ({{ formatBytes(storageSummary.iconBytes) }})
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-700/70 text-[11px] text-zinc-600 dark:text-zinc-300 font-mono">
                  介绍/README {{ storageSummary.readmeCount }} ({{ formatBytes(storageSummary.readmeBytes) }})
                </span>
              </div>

              <p v-if="cacheClearNote" class="text-[11px] text-emerald-600 dark:text-emerald-400">
                {{ cacheClearNote }}
              </p>
            </div>

            <!-- Global Shortcut Customization -->
            <div class="space-y-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
              <div class="flex items-center justify-between">
                <div>
                  <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">全局唤起快捷键</h4>
                  <p class="text-[11px] text-zinc-500 dark:text-zinc-400">选择或自定义系统任意位置呼出/隐藏工作台的快捷键</p>
                </div>
                <button
                  @click="startRecordingShortcut"
                  class="oil-btn px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold cursor-pointer"
                  :class="recordingShortcut ? 'bg-emerald-600 text-white border-emerald-500 ring-2 ring-emerald-500/35' : 'bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700'"
                >
                  {{ recordingShortcut ? '请按下组合键...' : formatAccelerator(settings.globalShortcut) }}
                </button>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="preset in shortcutPresets"
                  :key="preset.value"
                  @click="settings.globalShortcut = preset.value"
                  :class="settings.globalShortcut === preset.value ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'"
                  class="oil-btn px-2 py-0.5 rounded-md text-[11px] font-mono cursor-pointer"
                >
                  {{ preset.label }}
                </button>
              </div>
            </div>

            <!-- Keyboard Shortcuts Table -->
            <div class="space-y-1.5 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-bold text-zinc-800 dark:text-zinc-200">键盘快捷键速查</h4>
                <span class="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">macOS Optimized</span>
              </div>

              <div class="space-y-1 text-xs">
                <div
                  v-for="(sc, idx) in shortcutsList"
                  :key="idx"
                  class="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-zinc-50/60 dark:bg-zinc-800/30 text-[11px]"
                >
                  <span class="text-zinc-700 dark:text-zinc-300 font-medium">{{ sc.action }}</span>
                  <kbd class="px-2 py-0.5 rounded bg-white dark:bg-zinc-700/80 border border-zinc-200/90 dark:border-zinc-600 font-mono text-[11px] shadow-2xs text-zinc-700 dark:text-zinc-200 font-semibold">
                    {{ sc.key }}
                  </kbd>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      <!-- Footer Action Bar -->
      <div class="h-[52px] px-6 py-2 border-t border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between shrink-0 bg-zinc-50/50 dark:bg-zinc-950/40">
        <button
          @click="resetDefaults"
          class="oil-btn text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
        >
          恢复默认偏好
        </button>

        <span v-if="saveError" role="alert" class="mx-3 truncate text-xs text-rose-500" :title="saveError">{{ saveError }}</span>
        <div class="flex items-center space-x-2">
          <button
            @click="handleClose"
            class="oil-btn px-3.5 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
          >
            取消
          </button>
          <button
            @click="saveSettings"
            :disabled="saving"
            class="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-md shadow-emerald-600/20 oil-btn cursor-pointer flex items-center space-x-1.5"
          >
            <span>{{ saving ? '保存中...' : '保存偏好设置' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Settings,
  Palette,
  Code2,
  Zap,
  Database,
  Laptop,
  Sun,
  Moon,
  LayoutGrid,
  Boxes,
  Network,
  Terminal,
  Trash2,
  Upload,
  Download,
  FolderOpen,
  Rocket,
  Layers,
  X
} from 'lucide-vue-next';

const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.1';

const emit = defineEmits([
  'close',
  'saved',
  'export-config',
  'import-config',
  'sleep-all',
  'clean-cache',
  'theme-change'
]);

const activeTab = ref('general');
const saving = ref(false);
const saveError = ref('');
const recordingShortcut = ref(false);
const initialThemeMode = ref('system');
const savedOnce = ref(false);
const clearingReadmes = ref(false);
const cacheClearNote = ref('');
const detectedTools = ref({ editors: {}, terminals: {} });
const storageSummary = ref({
  configPath: '',
  launcherCount: 0,
  portfolioCount: 0,
  iconCount: 0,
  iconBytes: 0,
  readmeCount: 0,
  readmeBytes: 0,
  manualReadmeCount: 0,
  cachedReadmeCount: 0
});

const tabs = [
  { id: 'general', label: '常规与外观', icon: Palette },
  { id: 'toolchain', label: '开发工具链', icon: Code2 },
  { id: 'workflow', label: '工作流与引擎', icon: Zap },
  { id: 'data', label: '数据与快捷键', icon: Database }
];

const defaultSettings = {
  themeMode: 'system',
  defaultSection: 'launcher',
  defaultView: 'launchpad',
  preferredEditor: 'code',
  preferredTerminal: 'terminal',
  preferredShell: 'sh',
  autoLaunchBrowser: true,
  autoHealOrbStack: true,
  crashNotifications: true,
  pollInterval: 5000,
  openAtLogin: false,
  startHidden: false,
  globalShortcut: 'CommandOrControl+Shift+O'
};

const settings = ref({ ...defaultSettings });

const themeOptions = [
  { id: 'system', name: '跟随系统', desc: '根据 macOS 外观自动切换', icon: Laptop },
  { id: 'light', name: '暖色明亮', desc: '自然暖沙色系与高通透毛玻璃', icon: Sun },
  { id: 'dark', name: '深色曜石', desc: '沉浸黑曜石材质与绿色高亮', icon: Moon }
];

const sectionOptions = [
  { id: 'launcher', name: '启动台', desc: '专注 Docker 与本地开发服务一键启停', icon: Rocket },
  { id: 'portfolio', name: '全部项目', desc: '统一收录服务、桌面软件与 GitHub 仓库', icon: Layers }
];

const viewOptions = [
  { id: 'launchpad', name: '图标启动台', desc: '紧凑应用图标网格展示（默认）', icon: LayoutGrid },
  { id: 'list', name: '极简列表', desc: '单轴高扫读效率启动台', icon: Boxes },
  { id: 'ports', name: '端口监控', desc: '本机监听端口雷达与冲突诊断', icon: Network }
];

const editorOptions = [
  { id: 'code', name: 'VS Code' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'idea', name: 'IntelliJ' },
  { id: 'webstorm', name: 'WebStorm' },
  { id: 'zed', name: 'Zed' }
];

const terminalOptions = [
  { id: 'terminal', name: 'Terminal.app' },
  { id: 'iterm', name: 'iTerm2' },
  { id: 'warp', name: 'Warp' },
  { id: 'ghostty', name: 'Ghostty' }
];

const runtimeWorkflowToggles = [
  { key: 'autoLaunchBrowser', title: '启动后自动在浏览器打开前端', desc: '检测 HTTP 路由探活就绪后静默拉起系统默认浏览器' },
  { key: 'autoHealOrbStack', title: 'OrbStack 待机自愈唤醒', desc: '启动工程时若发现底层容器引擎处于休眠状态，自动静默拉起引擎' },
  { key: 'crashNotifications', title: '服务异常退出桌面通知', desc: '容器或后台服务意外退出时发送桌面通知，点击可直达日志排查' }
];

const systemWorkflowToggles = [
  { key: 'openAtLogin', title: '登录 macOS 时自动启动', desc: '系统登录完成后自动在后台拉起 Open-Easy 工作台' },
  { key: 'startHidden', title: '启动后静默驻留菜单栏', desc: '打开应用时不主动弹出主窗口，需要时通过托盘或全局快捷键唤起' }
];

const pollOptions = [
  { value: 3000, label: '3 秒', desc: '高敏探活' },
  { value: 5000, label: '5 秒', desc: '标准均衡' },
  { value: 10000, label: '10 秒', desc: '低功耗省电' }
];

const shortcutPresets = [
  { label: '⌘ + Shift + O', value: 'CommandOrControl+Shift+O' },
  { label: '⌥ + Space', value: 'Alt+Space' },
  { label: '⌘ + ⌥ + O', value: 'CommandOrControl+Alt+O' }
];

function formatAccelerator(acc) {
  return String(acc || 'CommandOrControl+Shift+O')
    .replace('CommandOrControl', '⌘')
    .replace('Alt', '⌥')
    .replace('Shift', '⇧')
    .replace('Control', '⌃')
    .replace(/\+/g, ' + ');
}

const shortcutsList = computed(() => [
  { action: '全局唤起 / 隐藏工作台面板', key: formatAccelerator(settings.value.globalShortcut) },
  { action: '打开全局快捷命令面板（跨启动台与全部项目）', key: '⌘ + K' },
  { action: '快速聚焦搜索过滤输入框', key: '⌘ + F' },
  { action: '方向键卡片网格焦点导航', key: '↑ / ↓ / ← / →' },
  { action: '展开当前选中项目详情 / 介绍面板', key: 'Space (空格)' },
  { action: '一键启动项目 / 打开前端网页', key: 'Enter (回车)' },
  { action: '关闭当前浮层弹窗 / 取消聚焦', key: 'Esc' }
]);

function handleShortcutKeyDown(e) {
  if (!recordingShortcut.value) return;
  e.preventDefault();
  e.stopPropagation();

  if (e.key === 'Escape') {
    recordingShortcut.value = false;
    return;
  }

  const modifiers = [];
  if (e.metaKey || e.ctrlKey) modifiers.push('CommandOrControl');
  if (e.altKey) modifiers.push('Alt');
  if (e.shiftKey) modifiers.push('Shift');

  const rawKey = e.key;
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(rawKey)) {
    return;
  }
  if (modifiers.length === 0) return;

  const normalizedKey = rawKey === ' ' ? 'Space' : (rawKey.length === 1 ? rawKey.toUpperCase() : rawKey);
  settings.value.globalShortcut = [...modifiers, normalizedKey].join('+');
  recordingShortcut.value = false;
}

function startRecordingShortcut() {
  recordingShortcut.value = !recordingShortcut.value;
}

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!num || num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

async function refreshStorageSummary() {
  if (!window.electronAPI?.getStorageSummary) return;
  try {
    const summary = await window.electronAPI.getStorageSummary();
    if (summary && typeof summary === 'object') {
      storageSummary.value = { ...storageSummary.value, ...summary };
    }
  } catch {}
}

onMounted(async () => {
  window.addEventListener('keydown', handleShortcutKeyDown, true);
  if (window.electronAPI?.getSettings) {
    try {
      const current = await window.electronAPI.getSettings();
      if (current) {
        const merged = { ...defaultSettings, ...current };
        if (merged.defaultView === 'bento') merged.defaultView = 'list';
        settings.value = merged;
        initialThemeMode.value = merged.themeMode || 'system';
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  }
  if (window.electronAPI?.detectInstalledTools) {
    try {
      const tools = await window.electronAPI.detectInstalledTools();
      if (tools) detectedTools.value = tools;
    } catch {}
  }
  await refreshStorageSummary();
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleShortcutKeyDown, true);
  if (!savedOnce.value && settings.value.themeMode !== initialThemeMode.value) {
    emit('theme-change', initialThemeMode.value);
  }
});

function selectTheme(mode) {
  settings.value.themeMode = mode;
  emit('theme-change', mode);
}

function handleClose() {
  if (!savedOnce.value && settings.value.themeMode !== initialThemeMode.value) {
    emit('theme-change', initialThemeMode.value);
  }
  emit('close');
}

function resetDefaults() {
  settings.value = { ...defaultSettings };
  emit('theme-change', defaultSettings.themeMode);
}

async function clearReadmeCache() {
  if (!window.electronAPI?.clearReadmeCache || clearingReadmes.value) return;
  clearingReadmes.value = true;
  cacheClearNote.value = '';
  try {
    const res = await window.electronAPI.clearReadmeCache();
    await refreshStorageSummary();
    if (res?.success) {
      cacheClearNote.value = `已清理 ${res.clearedCount || 0} 份缓存（已保留 ${res.keptManualCount || 0} 份自定义介绍）`;
    }
  } finally {
    clearingReadmes.value = false;
  }
}

async function openConfigFolder() {
  if (window.electronAPI?.openConfigFolder) {
    await window.electronAPI.openConfigFolder();
  }
}

async function saveSettings() {
  if (!window.electronAPI?.updateSettings) {
    savedOnce.value = true;
    emit('close');
    return;
  }
  saveError.value = '';
  saving.value = true;
  try {
    const cleanSettings = JSON.parse(JSON.stringify(settings.value));
    const saved = await window.electronAPI.updateSettings(cleanSettings);
    savedOnce.value = true;
    emit('saved', saved || cleanSettings);
    emit('close');
  } catch (err) {
    saveError.value = err.message || '无法保存偏好设置';
  } finally {
    saving.value = false;
  }
}
</script>
