<template>
  <div
    class="fixed inset-0 z-40 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4 select-none window-no-drag"
    @click.self="$emit('close')"
  >
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="`${project?.name || '项目'} 详情`"
      class="oil-modal-card bg-white dark:bg-[#18181b] rounded-3xl shadow-[0_24px_70px_rgba(0,0,0,0.3)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.75)] border border-zinc-200/90 dark:border-zinc-700/80 p-5 w-[540px] max-w-[94vw] max-h-[84vh] flex flex-col overflow-hidden text-zinc-800 dark:text-zinc-100 relative"
    >
      <!-- Close Button -->
      <button
        @click="$emit('close')"
        class="oil-btn absolute top-4 right-4 text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100 w-7 h-7 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer z-10"
        title="关闭 (Esc)"
      >
        <X :size="15" />
      </button>

      <!-- Compact Modal Header -->
      <div class="shrink-0 mb-3">
        <div class="flex items-start justify-between gap-3 pr-8 mb-3">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <!-- Clickable Icon -->
            <div
              @click="showIconPicker = true"
              class="w-12 h-12 flex items-center justify-center text-white shrink-0 relative group cursor-pointer"
              :class="isNativeAppIcon ? '' : 'squircle icon-gloss-light overflow-hidden'"
              :style="{ background: displayGradient }"
              title="更换项目图标"
            >
              <img
                v-if="project.customIcon"
                :src="project.customIcon"
                alt=""
                class="w-full h-full select-none pointer-events-none"
                :class="isNativeAppIcon ? (isAppProject ? 'object-contain scale-[1.18]' : 'object-cover squircle') : 'object-cover'"
              />
              <span v-else-if="project.customEmoji" class="text-2xl select-none">
                {{ project.customEmoji }}
              </span>
              <TechIcon v-else :name="effectiveTech" :size="24" />

              <div class="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                <Camera :size="14" />
              </div>
            </div>

            <!-- Title, Tech & Description -->
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <input
                  v-if="isEditingName"
                  ref="nameInputRef"
                  type="text"
                  v-model="editedName"
                  @blur="saveProjectName"
                  @keydown.enter="saveProjectName"
                  @keydown.esc="isEditingName = false"
                  class="flex-1 min-w-0 text-sm font-bold text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-lg border border-emerald-500 outline-none"
                />
                <button
                  v-else
                  @click="startEditName"
                  class="group text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer flex items-center gap-1 text-left"
                  title="点击修改项目名称"
                >
                  <span class="truncate">{{ project.name }}</span>
                  <Pencil :size="11" class="text-zinc-400 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
                </button>

                <span class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                  {{ effectiveTech }}
                </span>

                <span
                  v-if="project.gitBranch"
                  class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0 flex items-center gap-1"
                >
                  <GitBranch :size="11" class="text-zinc-500" />
                  <span>{{ project.gitBranch }}</span>
                </span>
              </div>

              <input
                v-if="isEditingDesc"
                ref="descInputRef"
                type="text"
                v-model="editedDesc"
                @blur="saveProjectDesc"
                @keydown.enter="saveProjectDesc"
                @keydown.esc="isEditingDesc = false"
                class="mt-1 w-full text-xs text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-lg border border-emerald-500 outline-none"
                placeholder="输入项目说明..."
              />
              <p
                v-else
                @click="startEditDesc"
                class="text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5 cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-200"
                title="点击修改项目说明"
              >
                {{ project.description || project.projectDir || project.composePath }}
              </p>
            </div>
          </div>
        </div>

        <!-- Primary Action + Quick Utilities Row -->
        <div class="flex items-center justify-between gap-2 mb-3">
          <div class="flex items-center gap-1.5">
            <button
              v-if="project.status === 'starting'"
              disabled
              class="px-3.5 py-1.5 bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 font-medium rounded-xl text-xs flex items-center gap-1.5 cursor-not-allowed"
            >
              <Loader2 :size="13" class="animate-spin" />
              <span>{{ startingText }}</span>
            </button>

            <template v-else-if="project.status === 'running'">
              <button
                v-if="project.frontendUrl"
                @click="$emit('open-browser', project.frontendUrl)"
                class="oil-btn px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Globe :size="13" />
                <span>打开网页</span>
              </button>
              <button
                @click="$emit('stop-project', project)"
                :disabled="isStopping"
                class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 dark:hover:text-rose-300 disabled:opacity-60 disabled:cursor-not-allowed font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
              >
                <Loader2 v-if="isStopping" :size="12" class="animate-spin" />
                <Square v-else :size="11" class="fill-current" />
                <span>{{ isStopping ? '停止中...' : '停止' }}</span>
              </button>
              <button
                @click="$emit('restart-project', project)"
                :disabled="isStopping"
                class="oil-btn w-8 h-8 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl flex items-center justify-center cursor-pointer"
                title="重启"
              >
                <RotateCw :size="13" />
              </button>
              <button
                v-if="project.hasBuild && !isDevGroup"
                @click="$emit('rebuild-start', project)"
                class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-200 flex items-center gap-1 cursor-pointer"
                title="重建最新镜像并重启"
              >
                <Hammer :size="12" />
                <span>重建更新</span>
              </button>
            </template>

            <template v-else>
              <button
                @click="$emit('start-project', project)"
                class="oil-btn px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Rocket :size="13" />
                <span>{{ isDevGroup ? '开发模式启动' : '成品模式启动' }}</span>
              </button>
              <button
                v-if="project.hasBuild && !isDevGroup"
                @click="$emit('rebuild-start', project)"
                class="oil-btn px-3 py-1.5 rounded-xl text-xs font-medium bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-200 flex items-center gap-1 cursor-pointer"
                title="重新构建最新源码后启动"
              >
                <Hammer :size="12" />
                <span>重建并启动</span>
              </button>
            </template>
          </div>

          <!-- Compact Developer Tools -->
          <div class="flex items-center gap-1">
            <button
              @click="$emit('open-editor', dirOrCompose, preferredEditor)"
              class="oil-btn px-2.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              :title="`用 ${currentEditorName} 打开`"
            >
              <Code2 :size="12" />
              <span>{{ currentEditorName }}</span>
            </button>
            <button
              @click="$emit('open-terminal', dirOrCompose)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="在终端中打开"
            >
              <Terminal :size="13" />
            </button>
            <button
              @click="$emit('show-finder', dirOrCompose)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="在访达中显示"
            >
              <Folder :size="13" />
            </button>
            <button
              @click="$emit('toggle-pin', project)"
              :class="project.pinned ? 'bg-amber-500 text-white' : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'"
              class="oil-btn w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
              :title="project.pinned ? '取消置顶' : '置顶此项目'"
            >
              <Pin :size="13" />
            </button>
          </div>
        </div>

        <!-- 2-Tab Segmented Bar with Sliding Spring Pill -->
        <div
          class="relative grid grid-cols-2 p-1 bg-zinc-100/90 dark:bg-zinc-800/80 rounded-xl text-xs select-none"
          :style="{ '--idx': activeTabIndex }"
        >
          <span
            aria-hidden="true"
            class="oil-sliding-pill absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/2)] rounded-lg bg-white dark:bg-zinc-700 shadow-xs pointer-events-none"
            :style="{ transform: `translateX(${activeTabIndex * 100}%)` }"
          ></span>
          <button
            v-for="tab in tabs"
            :key="tab.id"
            @click="activeTab = tab.id"
            :class="activeTab === tab.id ? 'text-zinc-900 dark:text-zinc-100 font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="oil-btn relative z-10 py-1.5 rounded-lg flex items-center justify-center gap-1.5 text-xs cursor-pointer"
          >
            <component :is="tab.icon" :size="13" />
            <span>{{ tab.label }}</span>
          </button>
        </div>
      </div>

      <!-- Scrollable Tab Body -->
      <div ref="detailBody" class="flex-1 overflow-y-auto pr-1 space-y-3">
        <div
          v-if="project.configMissing"
          class="px-3 py-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/50 rounded-xl flex items-center justify-between text-xs"
        >
          <div class="flex items-center gap-2 text-rose-800 dark:text-rose-200 min-w-0 flex-1">
            <AlertTriangle :size="14" class="shrink-0 text-rose-600 dark:text-rose-400" />
            <span class="truncate">项目路径不存在：{{ project.projectDir || project.composePath }}</span>
          </div>
          <button
            @click="$emit('relocate-project', project)"
            class="oil-btn px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white font-medium rounded-lg text-[11px] shrink-0 ml-2 flex items-center gap-1 cursor-pointer"
          >
            <FolderSearch :size="11" />
            <span>重新定位</span>
          </button>
        </div>

        <!-- TAB 1: Run (Entry URL + 2-Choice Mode + Collapsible Live Logs) -->
        <div v-if="activeTab === 'run'" class="space-y-2.5">
          <!-- Prominent At-a-Glance Entry URL Bar -->
          <div class="rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/80 dark:border-zinc-700/70 px-3 py-2.5 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  :class="project.status === 'running' ? 'bg-emerald-500 led-green-light' : 'bg-zinc-300 dark:bg-zinc-600'"
                ></span>
                <span class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 shrink-0">访问地址</span>
                <button
                  v-if="displayEntryUrl"
                  @click="$emit('open-browser', displayEntryUrl)"
                  class="oil-btn text-[13px] font-mono font-semibold truncate text-left cursor-pointer"
                  :class="project.status === 'running'
                    ? 'text-emerald-700 dark:text-emerald-400 hover:underline'
                    : 'text-zinc-900 dark:text-zinc-100 hover:text-emerald-600 dark:hover:text-emerald-400'"
                  :title="`在浏览器中打开 ${displayEntryUrl}`"
                >
                  {{ displayEntryUrl }}
                </button>
                <span v-else class="text-[11px] text-zinc-500 dark:text-zinc-400">未配置</span>
              </div>

              <div class="flex flex-wrap items-center gap-1">
                <button
                  v-if="showBackendPortBadge(project, mainEntryPort)"
                  @click="copyText(`http://localhost:${project.backendPort}`, 'backend_url', '后端地址')"
                  title="复制后端地址"
                  class="oil-btn rounded-md bg-zinc-200/70 px-1.5 py-1 text-[11px] font-mono text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-700/70 dark:text-zinc-200 cursor-pointer"
                >
                  {{ copiedField === 'backend_url' ? '已复制后端' : `后端 :${project.backendPort}` }}
                </button>
                <button
                  v-if="displayEntryUrl"
                  @click="copyText(displayEntryUrl, 'entry_url', '访问地址')"
                  class="oil-btn px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200/80 dark:border-zinc-700 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
                  title="复制访问地址"
                >
                  <Check v-if="copiedField === 'entry_url'" :size="11" class="text-emerald-600 dark:text-emerald-400" />
                  <Copy v-else :size="11" />
                  <span>{{ copiedField === 'entry_url' ? '已复制' : '复制' }}</span>
                </button>
                <button
                  v-if="displayEntryUrl"
                  @click="handlePingRoute()"
                  :disabled="pinging"
                  class="oil-btn px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200/80 dark:border-zinc-700 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer"
                  title="检测服务端口连通性"
                >
                  {{ pinging ? '探测中' : '探活' }}
                </button>
                <button
                  @click="toggleUrlEditor"
                  class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-700/60 cursor-pointer"
                >
                  {{ editingUrl ? '收起' : '修改' }}
                </button>
              </div>
            </div>

            <div v-if="editingUrl" class="space-y-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-700/60">
              <div class="flex items-center gap-2">
                <input
                  v-model="customUrl"
                  @keydown.enter="saveUrl"
                  type="text"
                  class="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-zinc-800 dark:text-zinc-100 focus:border-emerald-500"
                />
                <button
                  @click="saveUrl"
                  class="oil-btn px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shrink-0"
                >
                  保存
                </button>
              </div>
              <div v-if="project.orbLocalUrl" class="flex items-center justify-between text-[11px]">
                <span class="text-zinc-500 dark:text-zinc-400">快速切换域名</span>
                <div class="flex items-center gap-1.5">
                  <button
                    @click="switchUrlMode('localhost')"
                    class="oil-btn text-[11px] px-2 py-0.5 rounded bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
                  >
                    localhost
                  </button>
                  <button
                    @click="switchUrlMode('orb')"
                    class="oil-btn text-[11px] px-2 py-0.5 rounded bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
                  >
                    .orb.local
                  </button>
                </div>
              </div>
            </div>

            <p
              v-if="pingResult"
              class="text-[11px] font-mono pt-0.5"
              :class="pingResult.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'"
            >
              {{ pingResult.ok ? `已连通 (${pingResult.statusCode || 'TCP Ready'}, ${pingResult.latencyMs}ms)` : `暂不可达：${pingResult.error || '连接被拒绝'}` }}
            </p>
          </div>

          <!-- Simple 2-Choice Mode Toggle (when Docker Compose exists) -->
          <div v-if="project.hasCompose || project.composePath" class="space-y-2">
            <div class="flex items-center justify-between text-[11px] px-0.5">
              <span class="font-medium text-zinc-600 dark:text-zinc-400">启动方式</span>
              <span class="text-zinc-500 dark:text-zinc-400">
                {{ isDevGroup ? '本地直接跑命令，改代码即时热更' : '运行打包后的 Docker 容器' }}
              </span>
            </div>
            <div class="relative grid grid-cols-2 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl text-xs select-none">
              <span
                aria-hidden="true"
                class="oil-sliding-pill absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/2)] rounded-lg bg-zinc-900 dark:bg-emerald-600 shadow-xs pointer-events-none"
                :style="{ transform: `translateX(${isDevGroup ? 0 : 100}%)` }"
              ></span>
              <button
                @click="selectModeGroup('dev')"
                :class="isDevGroup ? 'text-white font-semibold' : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'"
                class="oil-btn relative z-10 py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>开发模式</span>
                <span class="text-[11px] opacity-75 font-normal">热更新</span>
              </button>
              <button
                @click="selectModeGroup('docker')"
                :class="!isDevGroup ? 'text-white font-semibold' : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'"
                class="oil-btn relative z-10 py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>成品模式</span>
                <span class="text-[11px] opacity-75 font-normal">Docker</span>
              </button>
            </div>

            <!-- Only shown in Dev mode when project actually has DB/multi-service containers -->
            <label
              v-if="isDevGroup && hasContainerDeps"
              class="flex items-center gap-2 px-1 text-[11px] text-zinc-600 dark:text-zinc-400 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                :checked="effectiveMode === 'hybrid'"
                @change="toggleContainerDeps($event)"
                class="rounded border-zinc-300 dark:border-zinc-600 accent-emerald-600 cursor-pointer"
              />
              <span class="truncate">同时启动容器依赖（{{ depServiceHint }}）</span>
            </label>
          </div>
          <div v-else class="flex items-center justify-between text-[11px] px-1 text-zinc-500 dark:text-zinc-400">
            <span>启动方式</span>
            <span class="font-medium text-emerald-700 dark:text-emerald-400">开发模式 · 本地热更新</span>
          </div>

          <!-- Quick Multi-Service Toggle Pills (only in Docker 成品模式 when multiple services exist) -->
          <div v-if="!isDevGroup && serviceList.length > 1" class="flex flex-wrap items-center gap-1.5">
            <span
              v-for="svc in serviceList"
              :key="svc.name"
              class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-[11px] font-mono text-zinc-700 dark:text-zinc-200"
            >
              <span class="w-1.5 h-1.5 rounded-full" :class="svc.isRunning ? 'bg-emerald-500' : 'bg-zinc-400'"></span>
              <span>{{ svc.name }}</span>
              <span v-if="svc.hostPort" class="text-zinc-500 dark:text-zinc-400">:{{ svc.hostPort }}</span>
              <button
                @click="handleServiceAction(svc.name, svc.isRunning ? 'stop' : 'start')"
                class="oil-btn text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {{ svc.isRunning ? '停' : '启' }}
              </button>
            </span>
          </div>

          <!-- Subtle Docker Source Change Strip -->
          <div
            v-if="project.sourceChanged && !isDevGroup"
            class="rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/70 dark:border-amber-800/50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
          >
            <div class="flex items-center gap-2 text-amber-900 dark:text-amber-200 min-w-0 flex-1">
              <Hammer :size="13" class="shrink-0 text-amber-600 dark:text-amber-400" />
              <span class="truncate">{{ project.sourceChangedReason || '检测到代码变更，建议重建镜像或切换到开发模式' }}</span>
            </div>
            <button
              @click="$emit('rebuild-start', project)"
              class="oil-btn text-[11px] font-medium text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-100 shrink-0 cursor-pointer"
            >
              {{ project.status === 'running' ? '重建更新' : '重建并启动' }}
            </button>
          </div>

          <!-- Start Error Notice -->
          <div
            v-if="lastStartError && project.status !== 'running'"
            class="px-3 py-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/50 rounded-xl flex items-center justify-between gap-2 text-xs"
          >
            <div class="flex items-center gap-2 text-rose-800 dark:text-rose-200 min-w-0 flex-1">
              <AlertTriangle :size="13" class="shrink-0 text-rose-600 dark:text-rose-400" />
              <span class="truncate">上次启动失败：{{ lastStartError }}</span>
            </div>
            <button
              @click="$emit('start-project', project)"
              class="oil-btn px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white font-medium rounded-lg text-[11px] shrink-0 cursor-pointer"
            >
              重试启动
            </button>
          </div>

          <!-- Port Conflict Notices -->
          <div
            v-for="c in effectiveConflicts"
            :key="c.port"
            class="px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 rounded-xl flex items-center justify-between gap-2 text-xs"
          >
            <div class="flex items-center gap-2 text-amber-800 dark:text-amber-200 min-w-0">
              <AlertTriangle :size="13" class="shrink-0 text-amber-600 dark:text-amber-400" />
              <span class="truncate">端口 :{{ c.port }} 被占用 ({{ c.details || '未知进程' }})</span>
            </div>
            <button
              v-if="c.pid || c.port"
              @click="$emit('kill-conflict-process', { pid: c.pid, port: c.port })"
              class="oil-btn px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white font-medium rounded-lg text-[11px] shrink-0 cursor-pointer"
            >
              释放端口
            </button>
          </div>

          <!-- Mismatch Banner when switched mode differs from active runtime -->
          <div
            v-if="modeMismatchReason"
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 text-[11px]"
          >
            <div class="flex items-center gap-1.5 text-amber-800 dark:text-amber-200 min-w-0">
              <AlertTriangle :size="13" class="shrink-0 text-amber-600 dark:text-amber-400" />
              <span class="truncate">{{ modeMismatchReason }}</span>
            </div>
            <button
              @click="$emit('restart-project', project)"
              class="oil-btn px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium shrink-0 cursor-pointer"
            >
              立即重启切换
            </button>
          </div>

          <!-- Collapsible Live Logs Accordion (collapsed by default) -->
          <div class="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-zinc-50/70 dark:bg-zinc-900/50">
            <button
              @click="showLogs = !showLogs"
              class="oil-btn w-full px-3.5 py-2.5 flex items-center justify-between text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
            >
              <div class="flex items-center gap-2 min-w-0">
                <ScrollText :size="14" class="text-zinc-600 dark:text-zinc-300 shrink-0" />
                <span class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">实时日志</span>
                <span
                  v-if="lastStartError && project.status !== 'running'"
                  class="px-1.5 py-0.5 rounded-md text-[11px] leading-none font-medium bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 shrink-0"
                >
                  有报错
                </span>
                <span
                  v-else-if="project.waitingForReady"
                  class="text-xs text-orange-600 dark:text-orange-400"
                >
                  等待服务就绪
                </span>
                <span
                  v-else-if="project.status === 'running'"
                  class="px-1.5 py-0.5 rounded-md text-[11px] leading-none font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 shrink-0"
                >
                  运行中
                </span>
              </div>
              <div class="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                <span>{{ showLogs ? '收起' : '展开查看' }}</span>
                <ChevronDown :size="14" class="transition-transform duration-150" :class="showLogs ? 'rotate-180' : ''" />
              </div>
            </button>

            <div v-if="showLogs" class="p-2.5 pt-0">
              <LogsDrawer
                :show="true"
                :project="project"
                :service-list="serviceList"
                :initial-service="initialLogService"
                @close="showLogs = false"
              />
            </div>
          </div>
        </div>

        <!-- TAB 2: Settings (Basics + Collapsible Accordions) -->
        <div v-else-if="activeTab === 'settings'" class="space-y-3">
          <PortConfiguration
            v-if="project.projectType !== 'app'"
            :key="project.id"
            :item="project"
            :projects="projects"
            :portfolio-items="portfolioItems"
            :save="updates => saveConfig({ id: project.id, updates })"
            :restart="() => emit('restart-project', project)"
          />

          <!-- Compact Single-Line Dev Command (configured inside Settings) -->
          <div v-if="isDevGroup" class="rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/70 dark:border-zinc-700/60 px-3 py-2 space-y-2">
            <div class="flex items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <span class="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">启动命令</span>
                <code class="text-xs font-mono text-zinc-800 dark:text-zinc-100 truncate">
                  {{ project.devCommand || '未设置' }}
                </code>
                <span v-if="project.devPid" class="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                  PID {{ project.devPid }}
                </span>
              </div>
              <button
                @click="editingCommand = !editingCommand"
                class="oil-btn text-[11px] text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 font-medium cursor-pointer shrink-0"
              >
                {{ editingCommand ? '收起' : '修改' }}
              </button>
            </div>

            <div v-if="editingCommand" class="space-y-2 pt-1.5 border-t border-zinc-200/70 dark:border-zinc-700/60">
              <div class="flex items-center gap-2">
                <input
                  v-model="draftDevCommand"
                  @keydown.enter="saveDevCommand"
                  type="text"
                  placeholder="如 pnpm dev / npm run dev / python3 app.py"
                  class="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
                <button
                  @click="saveDevCommand"
                  class="oil-btn px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shrink-0"
                >
                  保存
                </button>
              </div>
              <div v-if="suggestedDevScripts.length > 0" class="flex flex-wrap gap-1.5">
                <button
                  v-for="sc in suggestedDevScripts"
                  :key="sc.name"
                  @click="applyDetectedScript(sc.command)"
                  :class="draftDevCommand === sc.command
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:border-emerald-400'"
                  class="oil-btn px-2 py-0.5 rounded-md border text-[11px] font-mono cursor-pointer"
                >
                  {{ sc.command }}
                </button>
              </div>
              <div v-else class="flex flex-wrap gap-1.5">
                <button
                  v-for="preset in quickDevPresets"
                  :key="preset"
                  @click="applyDetectedScript(preset)"
                  :class="draftDevCommand === preset
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:border-emerald-400'"
                  class="oil-btn px-2 py-0.5 rounded-md border text-[11px] font-mono cursor-pointer"
                >
                  {{ preset }}
                </button>
              </div>
            </div>
            <LocalLaunchSettings
              :project="project"
              @update="emit('update-config', { id: project.id, updates: $event })"
            />
          </div>

          <!-- Tags -->
          <div class="space-y-1.5">
            <span class="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">标签</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-for="tag in currentTags"
                :key="tag"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
              >
                <span>#{{ tag }}</span>
                <button @click="removeTag(tag)" class="hover:text-rose-500 cursor-pointer flex items-center">
                  <X :size="11" />
                </button>
              </span>
              <input
                v-model="newTagInput"
                @keydown.enter="addCustomTag"
                type="text"
                placeholder="+ 回车添加"
                class="px-2.5 py-1 rounded-full text-[11px] bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 outline-none focus:border-emerald-500 w-28"
              />
            </div>
          </div>

          <!-- Collapsible Advanced Accordions (all closed by default) -->
          <div class="space-y-2 pt-1">
            <!-- 1. Environment Variables -->
            <div class="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-zinc-50/70 dark:bg-zinc-900/50">
              <button
                @click="toggleSection('env')"
                class="oil-btn w-full px-3.5 py-2.5 flex items-center justify-between text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <FileSliders :size="14" class="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div class="min-w-0">
                    <div class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">环境变量 (.env)</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">管理 .env 配置文件</div>
                  </div>
                </div>
                <ChevronDown :size="14" class="text-zinc-400 shrink-0 transition-transform duration-150" :class="openSection === 'env' ? 'rotate-180' : ''" />
              </button>
              <div v-if="openSection === 'env'" class="px-3.5 pb-3.5 pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/80">
                <EnvEditorDrawer
                  :show="true"
                  :embedded="true"
                  :project="projectForEnv"
                  @close="openSection = ''"
                  @toast="(icon, msg) => emit('notify', { icon, msg })"
                  @restart-project="$emit('restart-project', project)"
                />
              </div>
            </div>

            <!-- 2. Custom Quick Scripts -->
            <div class="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-zinc-50/70 dark:bg-zinc-900/50">
              <button
                @click="toggleSection('scripts')"
                class="oil-btn w-full px-3.5 py-2.5 flex items-center justify-between text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <TerminalSquare :size="14" class="text-zinc-600 dark:text-zinc-300 shrink-0" />
                  <div class="min-w-0">
                    <div class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">快捷脚本</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {{ (project.scripts || []).length ? `${project.scripts.length} 个常用命令` : '添加迁移 / 构建等终端命令' }}
                    </div>
                  </div>
                </div>
                <ChevronDown :size="14" class="text-zinc-400 shrink-0 transition-transform duration-150" :class="openSection === 'scripts' ? 'rotate-180' : ''" />
              </button>
              <div v-if="openSection === 'scripts'" class="px-3 pb-3 pt-1 space-y-2">
                <div class="flex items-center justify-end">
                  <button
                    @click="showAddScript = !showAddScript"
                    class="oil-btn px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium cursor-pointer"
                  >
                    {{ showAddScript ? '收起表单' : '+ 添加脚本' }}
                  </button>
                </div>

                <div v-if="showAddScript" class="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 space-y-2">
                  <div class="grid grid-cols-2 gap-2">
                    <input
                      v-model="draftScript.name"
                      type="text"
                      placeholder="名称 (如：数据库迁移)"
                      class="px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 text-xs focus:outline-none focus:border-emerald-500"
                    />
                    <input
                      v-model="draftScript.command"
                      type="text"
                      placeholder="命令 (如：npx prisma migrate dev)"
                      class="px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div class="flex justify-end">
                    <button
                      @click="addProjectScript"
                      class="oil-btn px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                    >
                      保存脚本
                    </button>
                  </div>
                </div>

                <div v-if="(project.scripts || []).length === 0 && !showAddScript" class="text-[11px] text-zinc-500 dark:text-zinc-400">
                  暂无快捷脚本，可添加常用迁移、Seed 或安装依赖命令并在终端一键执行。
                </div>

                <div v-else class="space-y-1.5">
                  <div
                    v-for="sc in project.scripts || []"
                    :key="sc.id"
                    class="flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200/60 dark:border-zinc-800 text-xs"
                  >
                    <div class="min-w-0 pr-2">
                      <div class="font-medium text-zinc-800 dark:text-zinc-100 truncate">{{ sc.name }}</div>
                      <div class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">{{ sc.command }}</div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      <button
                        @click="handleRunScript(sc)"
                        class="oil-btn px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[11px] font-medium cursor-pointer"
                      >
                        运行
                      </button>
                      <button
                        @click="removeProjectScript(sc.id)"
                        class="oil-btn px-2 py-1 rounded-lg text-zinc-500 hover:text-rose-600 text-[11px] cursor-pointer"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. Databases (only shown when DB services detected) -->
            <div v-if="dbServices.length > 0" class="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-zinc-50/70 dark:bg-zinc-900/50">
              <button
                @click="toggleSection('db')"
                class="oil-btn w-full px-3.5 py-2.5 flex items-center justify-between text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <Database :size="14" class="text-sky-600 dark:text-sky-400 shrink-0" />
                  <div class="min-w-0">
                    <div class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">数据库管理</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{{ dbServices.length }} 个服务 · 连接 / 备份 / 恢复</div>
                  </div>
                </div>
                <ChevronDown :size="14" class="text-zinc-400 shrink-0 transition-transform duration-150" :class="openSection === 'db' ? 'rotate-180' : ''" />
              </button>
              <div v-if="openSection === 'db'" class="px-3.5 pb-3.5 pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/80">
                <DatabaseTab
                  :key="project.id"
                  :compose-path="project.composePath"
                  :db-services="dbServices"
                  :detected-web-admin="detectedWebAdmin"
                  :opening-db-terminal="openingDbTerminal"
                  :restoring-db="restoringDb"
                  :dumping-db="dumpingDb"
                  :show-db-passwords="showDbPasswords"
                  :copied-field="copiedField"
                  @open-web-admin="openWebAdmin"
                  @open-db-client="openDbClient"
                  @open-db-terminal="handleOpenDbTerminal"
                  @restore-db="handleRestoreDatabase"
                  @dump-db="handleDumpDatabase"
                  @restore-backup-file="handleRestoreBackupFile"
                  @toggle-password="toggleDbPassword"
                  @copy-text="copyText"
                />
              </div>
            </div>

            <!-- 4. Docker Maintenance (only shown when composePath exists) -->
            <div v-if="project.composePath" class="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-zinc-50/70 dark:bg-zinc-900/50">
              <button
                @click="toggleSection('docker')"
                class="oil-btn w-full px-3.5 py-2.5 flex items-center justify-between text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <Box :size="14" class="text-amber-600 dark:text-amber-400 shrink-0" />
                  <div class="min-w-0">
                    <div class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">Docker 容器维护</div>
                    <div class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">资源监控 / 强制重建 / 拉取镜像 / 配置覆写</div>
                  </div>
                </div>
                <ChevronDown :size="14" class="text-zinc-400 shrink-0 transition-transform duration-150" :class="openSection === 'docker' ? 'rotate-180' : ''" />
              </button>
              <div v-if="openSection === 'docker'" class="px-3.5 pb-3.5 pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/80 space-y-3">
                <div v-if="project.composeOverrides && project.composeOverrides.length > 0" class="flex items-center justify-between gap-2 text-xs">
                  <span class="text-zinc-600 dark:text-zinc-400 text-[11px] font-medium">Compose 覆写文件</span>
                  <select
                    :value="project.composeOverride || ''"
                    @change="updateOverrideFile($event.target.value)"
                    class="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-zinc-800 dark:text-zinc-200"
                  >
                    <option value="">仅默认 Compose 文件</option>
                    <option v-for="ov in project.composeOverrides" :key="ov" :value="ov">叠加 {{ ov }}</option>
                  </select>
                </div>

                <ResourceMetricsDrawer
                  :show="true"
                  :embedded="true"
                  :project-stats="projectStats"
                  :loading="loadingStats"
                  @close="openSection = ''"
                  @refresh="fetchProjectStats"
                  @exec-container="handleExecContainer"
                />

                <DevOpsDrawer
                  :show="true"
                  :embedded="true"
                  :operating="operating"
                  :compose-path="project.composePath"
                  @close="openSection = ''"
                  @rebuild="handleRebuild"
                  @pull="handlePull"
                  @reset-volumes="handleResetVolumes"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Fixed Modal Footer (Always in Viewport) -->
      <div class="shrink-0 pt-3 mt-2 border-t border-zinc-200/70 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
        <span>按 Esc 键关闭弹窗</span>
        <button
          @click="handleRemoveClick"
          :class="confirmRemove ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-zinc-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400'"
          class="oil-btn flex items-center gap-1 cursor-pointer"
          title="仅从列表移除，不会删除本地源码"
        >
          <Trash2 :size="12" />
          <span>{{ confirmRemove ? '再次点击确认移除' : '从工作台移除' }}</span>
        </button>
      </div>
    </div>

    <Transition name="oil-modal">
      <IconPickerModal
        v-if="showIconPicker"
        :project="project"
        @close="showIconPicker = false"
        @save="handleSaveIcon"
      />
    </Transition>
  </div>
</template>

<script setup>
import LocalLaunchSettings from './LocalLaunchSettings.vue';
import PortConfiguration from './PortConfiguration.vue';
import { endpointPort, showBackendPortBadge } from '../utils/portConfiguration.js';
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  X,
  Camera,
  Pencil,
  GitBranch,
  Globe,
  Square,
  RotateCw,
  Rocket,
  Hammer,
  AlertTriangle,
  Terminal,
  Folder,
  Code2,
  Pin,
  Trash2,
  FolderSearch,
  Loader2,
  ScrollText,
  Sliders,
  ChevronDown,
  FileSliders,
  TerminalSquare,
  Database,
  Box,
  Copy,
  Check
} from 'lucide-vue-next';
import IconPickerModal from './IconPickerModal.vue';
import TechIcon from './TechIcon.vue';
import DatabaseTab from './detail/DatabaseTab.vue';
import LogsDrawer from './detail/LogsDrawer.vue';
import EnvEditorDrawer from './detail/EnvEditorDrawer.vue';
import ResourceMetricsDrawer from './detail/ResourceMetricsDrawer.vue';
import DevOpsDrawer from './detail/DevOpsDrawer.vue';
import { getTechGradient } from '../utils/techPresets.js';
import { detectDatabaseService } from '../utils/databaseHelper.js';
import { isContainerRunning, maskUriPassword } from '../utils/runtimeUtils.js';

const props = defineProps({
  project: { type: Object, default: null },
  projects: { type: Array, default: () => [] },
  portfolioItems: { type: Array, default: () => [] },
  saveConfig: { type: Function, required: true },
  conflictInfo: { type: Object, default: null },
  conflictsList: { type: Array, default: () => [] },
  startingText: { type: String, default: '正在启动...' },
  isStopping: { type: Boolean, default: false },
  initialTab: { type: String, default: 'run' },
  initialLogService: { type: String, default: '' },
  lastStartError: { type: String, default: '' }
});

const emit = defineEmits([
  'close',
  'start-project',
  'rebuild-start',
  'stop-project',
  'restart-project',
  'remove-project',
  'open-browser',
  'open-editor',
  'open-terminal',
  'show-finder',
  'toggle-pin',
  'kill-conflict-process',
  'update-url',
  'update-icon',
  'update-tags',
  'update-scripts',
  'update-config',
  'relocate-project',
  'refresh-projects',
  'notify'
]);

const tabs = [
  { id: 'run', label: '运行', icon: ScrollText },
  { id: 'settings', label: '设置', icon: Sliders }
];

const activeTab = ref('run');
const detailBody = ref(null);
watch(activeTab, () => { if (detailBody.value) detailBody.value.scrollTop = 0; }, { flush: 'post' });
const showLogs = ref(false);
const activeTabIndex = computed(() => {
  const idx = tabs.findIndex((t) => t.id === activeTab.value);
  return idx >= 0 ? idx : 0;
});

const preferredEditor = ref('code');
const editorNames = {
  code: 'VS Code',
  cursor: 'Cursor',
  idea: 'IntelliJ',
  webstorm: 'WebStorm',
  zed: 'Zed'
};
const currentEditorName = computed(() => editorNames[preferredEditor.value] || 'VS Code');

const effectiveTech = computed(() => props.project?.customTech || props.project?.tech || 'Docker');
const isAppProject = computed(() => props.project?.projectType === 'app' || Boolean(props.project?.appPath));
const isNativeAppIcon = computed(() => Boolean(props.project?.customIcon) && !props.project?.customBgGradient);
const displayGradient = computed(() => {
  if (props.project?.customBgGradient) return props.project.customBgGradient;
  if (isNativeAppIcon.value) return 'transparent';
  return getTechGradient(effectiveTech.value);
});
const effectiveMode = computed(() => props.project?.launchMode || (props.project?.composePath ? 'docker' : 'local'));
const isDevGroup = computed(() => effectiveMode.value === 'local' || effectiveMode.value === 'hybrid');
const quickDevPresets = [
  'python3 -m http.server 3000',
  'npm run dev',
  'pnpm dev',
  'python3 app.py'
];
const isRunningDev = computed(() => Boolean(props.project?.devPid) || props.project?.devStatus === 'running');
const hasRunningContainer = computed(() => (props.project?.containers || []).some(isContainerRunning));
const modeMismatchReason = computed(() => {
  if (!props.project || props.project.status !== 'running' || props.isStopping) return '';
  if (isDevGroup.value && !isRunningDev.value && hasRunningContainer.value) {
    return '当前仍在运行成品容器';
  }
  if (!isDevGroup.value && isRunningDev.value) {
    return '当前仍在运行开发进程';
  }
  return '';
});
const hasContainerDeps = computed(() => dbServices.value.length > 0 || serviceList.value.length > 1);
const depServiceHint = computed(() =>
  dbServices.value.length > 0
    ? dbServices.value.map((d) => d.name).join(', ')
    : `${serviceList.value.length} 个服务`
);
const suggestedDevScripts = computed(() => {
  const all = Array.isArray(props.project?.detectedScripts) ? props.project.detectedScripts : [];
  const devLike = all.filter((sc) => /^(dev|serve|start|preview|watch|web|app|client|server)/i.test(sc.name || ''));
  return (devLike.length > 0 ? devLike : all).slice(0, 4);
});
const dirOrCompose = computed(() => props.project?.projectDir || props.project?.composePath || '');
const projectForEnv = computed(() => ({
  ...props.project,
  composePath: props.project?.composePath || props.project?.projectDir || ''
}));

const effectiveConflicts = computed(() => {
  if (Array.isArray(props.conflictsList) && props.conflictsList.length > 0) {
    return props.conflictsList;
  }
  if (props.conflictInfo && props.conflictInfo.occupied) {
    return [
      {
        port: props.project?.frontendPort,
        pid: props.conflictInfo.pid,
        details: props.conflictInfo.details
      }
    ];
  }
  return [];
});

onMounted(async () => {
  if (window.electronAPI?.getSettings) {
    try {
      const s = await window.electronAPI.getSettings();
      if (s?.preferredEditor) preferredEditor.value = s.preferredEditor;
    } catch {}
  }
});

const isEditingName = ref(false);
const editedName = ref('');
const nameInputRef = ref(null);

function startEditName() {
  editedName.value = props.project?.name || '';
  isEditingName.value = true;
  nextTick(() => {
    nameInputRef.value?.focus();
    nameInputRef.value?.select();
  });
}

async function saveProjectName() {
  if (!isEditingName.value) return;
  const newName = editedName.value.trim();
  isEditingName.value = false;
  if (newName && newName !== props.project?.name) {
    emit('update-config', { id: props.project.id, updates: { name: newName } });
  }
}

const isEditingDesc = ref(false);
const editedDesc = ref('');
const descInputRef = ref(null);

function startEditDesc() {
  editedDesc.value = props.project?.description || '';
  isEditingDesc.value = true;
  nextTick(() => {
    descInputRef.value?.focus();
    descInputRef.value?.select();
  });
}

async function saveProjectDesc() {
  if (!isEditingDesc.value) return;
  const newDesc = editedDesc.value.trim();
  isEditingDesc.value = false;
  if (newDesc !== props.project?.description) {
    emit('update-config', { id: props.project.id, updates: { description: newDesc } });
  }
}

const draftDevCommand = ref('');
const editingCommand = ref(false);
const openSection = ref('');

function selectModeGroup(group) {
  if (!props.project) return;
  if (group === 'dev' && !isDevGroup.value) {
    emit('update-config', { id: props.project.id, updates: { launchMode: 'local' } });
  } else if (group === 'docker' && isDevGroup.value) {
    emit('update-config', { id: props.project.id, updates: { launchMode: 'docker' } });
  }
}

function toggleContainerDeps(event) {
  if (!props.project) return;
  const checked = Boolean(event?.target?.checked);
  emit('update-config', { id: props.project.id, updates: { launchMode: checked ? 'hybrid' : 'local' } });
}

function toggleSection(name) {
  openSection.value = openSection.value === name ? '' : name;
  if (openSection.value === 'docker' && props.project?.status === 'running' && props.project?.composePath) {
    fetchProjectStats();
  }
}

function saveDevCommand() {
  if (!props.project) return;
  const cmd = draftDevCommand.value.trim();
  emit('update-config', { id: props.project.id, updates: { devCommand: cmd } });
  if (cmd) editingCommand.value = false;
}

function applyDetectedScript(cmd) {
  draftDevCommand.value = cmd;
  saveDevCommand();
}

function updateOverrideFile(fileName) {
  if (!props.project) return;
  emit('update-config', { id: props.project.id, updates: { composeOverride: fileName } });
}

const newTagInput = ref('');
const currentTags = computed(() => props.project?.tags || []);

function removeTag(tag) {
  if (!props.project) return;
  emit('update-tags', { id: props.project.id, tags: currentTags.value.filter((t) => t !== tag) });
}

function addCustomTag() {
  if (!props.project) return;
  const val = newTagInput.value.trim().replace(/^#+/, '');
  if (!val) return;
  if (!currentTags.value.includes(val)) {
    emit('update-tags', { id: props.project.id, tags: [...currentTags.value, val] });
  }
  newTagInput.value = '';
}

const showAddScript = ref(false);
const draftScript = ref({ name: '', command: '' });

function addProjectScript() {
  if (!props.project) return;
  const name = draftScript.value.name.trim();
  const command = draftScript.value.command.trim();
  if (!name || !command) return;
  const list = Array.isArray(props.project.scripts) ? props.project.scripts : [];
  const next = [...list, { id: `sc_${Date.now().toString(36)}`, name, command, target: 'host', service: '' }];
  emit('update-scripts', { id: props.project.id, scripts: next });
  draftScript.value = { name: '', command: '' };
  showAddScript.value = false;
}

function removeProjectScript(id) {
  if (!props.project) return;
  const list = Array.isArray(props.project.scripts) ? props.project.scripts : [];
  emit('update-scripts', { id: props.project.id, scripts: list.filter((s) => s.id !== id) });
}

async function handleRunScript(script) {
  const composePath = props.project?.composePath || '';
  const projectDir = props.project?.projectDir || '';
  if (!script?.command || (!composePath && !projectDir) || !window.electronAPI?.runProjectScript) return;
  try {
    const res = await window.electronAPI.runProjectScript({
      composePath,
      projectDir,
      command: script.command,
      target: script.target || 'host',
      service: script.service || ''
    });
    if (res?.success) {
      emit('notify', { icon: '⚡', msg: `已在终端执行脚本：${script.name}` });
    } else {
      emit('notify', { icon: '⚠️', msg: `执行失败：${res?.error || '未知错误'}` });
    }
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: `执行异常：${err.message}` });
  }
}

const customUrl = ref('');
const editingUrl = ref(false);
const localEntryUrl = computed(() => {
  const port = props.project?.frontendPort ?? props.project?.backendPort;
  return port ? `http://localhost:${port}` : '';
});
const displayEntryUrl = computed(() => props.project?.frontendUrl || localEntryUrl.value);
const mainEntryPort = computed(() => endpointPort(displayEntryUrl.value));
const operating = ref(false);
const operatingServices = ref({});
const pinging = ref(false);
const pingResult = ref(null);
const projectStats = ref(null);
const loadingStats = ref(false);
const dumpingDb = ref('');
const restoringDb = ref('');
const openingDbTerminal = ref('');
const showDbPasswords = ref({});
const copiedField = ref('');
const showIconPicker = ref(false);

const confirmRemove = ref(false);
let removeTimer = null;

function handleRemoveClick() {
  if (!props.project) return;
  if (confirmRemove.value) {
    if (removeTimer) clearTimeout(removeTimer);
    confirmRemove.value = false;
    emit('remove-project', props.project.id);
  } else {
    confirmRemove.value = true;
    removeTimer = setTimeout(() => {
      confirmRemove.value = false;
    }, 3000);
  }
}

onUnmounted(() => {
  if (removeTimer) clearTimeout(removeTimer);
});

function toggleUrlEditor() {
  if (!editingUrl.value) customUrl.value = displayEntryUrl.value;
  editingUrl.value = !editingUrl.value;
}

function switchUrlMode(mode) {
  if (!props.project) return;
  if (mode === 'orb' && props.project.orbLocalUrl) {
    customUrl.value = props.project.orbLocalUrl;
  } else {
    customUrl.value = localEntryUrl.value;
  }
  saveUrl();
}

function saveUrl() {
  if (customUrl.value && props.project) {
    emit('update-url', { id: props.project.id, url: customUrl.value });
    editingUrl.value = false;
  }
}

async function handlePingRoute() {
  if (!displayEntryUrl.value || !window.electronAPI?.pingRoute) return;
  pinging.value = true;
  try {
    const res = await window.electronAPI.pingRoute(displayEntryUrl.value);
    pingResult.value = res;
  } catch (err) {
    pingResult.value = { ok: false, error: err.message, latencyMs: 0 };
  } finally {
    pinging.value = false;
  }
}

async function handleServiceAction(serviceName, action) {
  if (!props.project?.composePath || operatingServices.value[serviceName] || !window.electronAPI) return;
  operatingServices.value = { ...operatingServices.value, [serviceName]: action };
  const fn = action === 'start' ? window.electronAPI.startService : window.electronAPI.stopService;
  try {
    const res = await fn?.(props.project.composePath, serviceName);
    if (res?.success) {
      emit('notify', { icon: '✨', msg: `服务 [${serviceName}] 操作完成` });
      emit('refresh-projects');
      fetchProjectStats();
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '操作失败' });
    }
  } finally {
    operatingServices.value = { ...operatingServices.value, [serviceName]: false };
  }
}

async function handleRebuild() {
  if (!props.project?.composePath || !window.electronAPI?.rebuildProject || operating.value) return;
  operating.value = true;
  activeTab.value = 'run';
  showLogs.value = true;
  emit('notify', { icon: '🔨', msg: '正在流式构建最新镜像并重启...' });
  try {
    const res = await window.electronAPI.rebuildProject({
      id: props.project.id,
      composePath: props.project.composePath,
      overrideFile: props.project.composeOverride || ''
    });
    if (res?.success) {
      emit('notify', { icon: '✨', msg: '镜像构建并启动成功' });
      emit('refresh-projects');
    } else {
      emit('notify', { icon: '⚠️', msg: `构建失败：${res?.error || '未知错误'}` });
    }
  } finally {
    operating.value = false;
  }
}

async function handlePull() {
  if (!props.project?.composePath || !window.electronAPI?.pullProject || operating.value) return;
  operating.value = true;
  emit('notify', { icon: '⬇️', msg: '正在拉取最新基础镜像...' });
  try {
    const res = await window.electronAPI.pullProject(props.project.composePath);
    emit('notify', res?.success ? { icon: '✨', msg: '镜像拉取完成' } : { icon: '⚠️', msg: res?.error || '拉取失败' });
  } finally {
    operating.value = false;
  }
}

async function handleResetVolumes() {
  if (!props.project?.composePath || !window.electronAPI?.resetProjectVolumes || operating.value) return;
  operating.value = true;
  activeTab.value = 'run';
  try {
    const res = await window.electronAPI.resetProjectVolumes(props.project.composePath);
    if (res?.success) {
      emit('notify', { icon: '✨', msg: '数据卷已重置并重新启动' });
      emit('refresh-projects');
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '重置失败' });
    }
  } finally {
    operating.value = false;
  }
}

async function fetchProjectStats() {
  if (!props.project?.composePath || props.project?.status !== 'running' || !window.electronAPI?.getProjectResourceUsage) {
    projectStats.value = null;
    return;
  }
  loadingStats.value = true;
  try {
    const res = await window.electronAPI.getProjectResourceUsage(props.project.composePath);
    projectStats.value = res && res.running ? res : null;
  } catch {
    projectStats.value = null;
  } finally {
    loadingStats.value = false;
  }
}

async function handleExecContainer(containerName) {
  if (!containerName || !window.electronAPI?.execContainer) return;
  await window.electronAPI.execContainer(containerName);
}

async function openDbClient(db) {
  if (!db?.uri || !window.electronAPI) return;
  if (window.electronAPI.openDatabaseClient) {
    const res = await window.electronAPI.openDatabaseClient(db.uri);
    if (!res?.success) {
      navigator.clipboard.writeText(db.uri);
      emit('notify', { icon: '📋', msg: '未检测到关联客户端，已复制连接串' });
    }
  }
}

function toggleDbPassword(dbName) {
  showDbPasswords.value[dbName] = !showDbPasswords.value[dbName];
}

function copyText(text, fieldKey, label) {
  if (!text) return;
  navigator.clipboard.writeText(text);
  copiedField.value = fieldKey;
  emit('notify', { icon: '📋', msg: fieldKey.startsWith('pass_') ? '已复制密码' : `已复制${label}: ${maskUriPassword(text)}` });
  setTimeout(() => {
    if (copiedField.value === fieldKey) copiedField.value = '';
  }, 1800);
}

async function handleDumpDatabase(db) {
  if (!db || !window.electronAPI?.dumpDatabase || !props.project?.composePath) return;
  dumpingDb.value = db.name;
  try {
    const res = await window.electronAPI.dumpDatabase({
      composePath: props.project.composePath,
      serviceName: db.name,
      dbType: db.type || 'postgres',
      dbConfig: { user: db.user, password: db.password, db: db.database || db.db }
    });
    emit('notify', res?.success ? { icon: '💾', msg: `已备份：${res.fileName}` } : { icon: '⚠️', msg: res?.error || '备份失败' });
  } finally {
    dumpingDb.value = '';
  }
}

async function handleRestoreDatabase(db) {
  if (!db || !window.electronAPI?.restoreDatabase || !props.project?.composePath) return;
  restoringDb.value = db.name;
  try {
    const res = await window.electronAPI.restoreDatabase({
      composePath: props.project.composePath,
      serviceName: db.name,
      dbType: db.type || 'postgres',
      dbConfig: { user: db.user, password: db.password, db: db.database || db.db }
    });
    if (res?.canceled) return;
    emit('notify', res?.success ? { icon: '📥', msg: `已还原至 [${db.name}]` } : { icon: '⚠️', msg: res?.error || '还原失败' });
  } finally {
    restoringDb.value = '';
  }
}

async function handleRestoreBackupFile({ db, filePath }) {
  if (!db || !filePath || !window.electronAPI?.restoreDatabaseFromFile || !props.project?.composePath) return;
  restoringDb.value = db.name;
  try {
    const res = await window.electronAPI.restoreDatabaseFromFile({
      composePath: props.project.composePath,
      serviceName: db.name,
      dbType: db.type || 'postgres',
      dbConfig: { user: db.user, password: db.password, db: db.database || db.db },
      filePath
    });
    if (res?.canceled) return;
    emit('notify', res?.success ? { icon: '📥', msg: `已回滚至 [${db.name}]` } : { icon: '⚠️', msg: res?.error || '回滚失败' });
  } finally {
    restoringDb.value = '';
  }
}

async function handleOpenDbTerminal(db) {
  if (!db || !window.electronAPI?.execDbShell || !props.project?.composePath) return;
  openingDbTerminal.value = db.name;
  try {
    await window.electronAPI.execDbShell({
      composePath: props.project.composePath,
      serviceName: db.name,
      dbInfo: { type: db.type, user: db.user, password: db.password, database: db.database || db.db }
    });
  } finally {
    openingDbTerminal.value = '';
  }
}

function handleSaveIcon(updates) {
  emit('update-icon', { id: props.project.id, updates });
  showIconPicker.value = false;
}

function mapLegacyTab(tabName) {
  if (!tabName || tabName === 'run' || tabName === 'services' || tabName === 'logs') return 'run';
  if (['settings', 'config', 'env', 'tools', 'database', 'devops', 'memo'].includes(tabName)) return 'settings';
  return 'run';
}

watch(
  [() => props.project?.id, () => props.initialTab],
  ([newId, newTab], oldPair) => {
    const oldId = Array.isArray(oldPair) ? oldPair[0] : undefined;
    const oldTab = Array.isArray(oldPair) ? oldPair[1] : undefined;
    if (!props.project) return;
    if (newId !== oldId) {
      activeTab.value = mapLegacyTab(newTab);
      showLogs.value = newTab === 'logs' || Boolean(props.initialLogService);
      customUrl.value = displayEntryUrl.value;
      editingUrl.value = false;
      draftDevCommand.value = props.project.devCommand || '';
      editingCommand.value = !props.project.devCommand;
      openSection.value = newTab === 'env' ? 'env' : '';
      pingResult.value = null;
      confirmRemove.value = false;
      projectStats.value = null;
    } else if (newTab && newTab !== oldTab) {
      activeTab.value = mapLegacyTab(newTab);
      if (newTab === 'env') openSection.value = 'env';
      if (newTab === 'logs') {
        showLogs.value = true;
      }
    }
  },
  { immediate: true }
);

watch(
  displayEntryUrl,
  (val) => {
    if (!editingUrl.value) {
      customUrl.value = val;
    }
  }
);

watch(
  () => props.lastStartError,
  (val) => {
    if (val && props.project?.status !== 'running') {
      showLogs.value = true;
    }
  },
  { immediate: true }
);

function extractHostPort(portsStr) {
  if (!portsStr) return null;
  const match = portsStr.match(/:(\d+)(?:->|:|\/|$)/) || portsStr.match(/(\d+)->/) || portsStr.match(/(\d+):/);
  return match ? parseInt(match[1], 10) : null;
}

const serviceList = computed(() => {
  if (!props.project) return [];
  const containers = Array.isArray(props.project.containers) ? props.project.containers : [];
  const declaredServices = Array.isArray(props.project.services) ? props.project.services : [];
  const parsedServices = Array.isArray(props.project.parsedServices) ? props.project.parsedServices : [];
  const containerByService = new Map();
  for (const c of containers) {
    const key = c.service || c.name;
    if (key && !containerByService.has(key)) containerByService.set(key, c);
  }

  let raw = [];
  if (declaredServices.length > 0) {
    const hasParsed = parsedServices.length > 0;
    const seen = new Set();
    raw = declaredServices.map((s, idx) => {
      seen.add(s);
      const matched = containerByService.get(s);
      return {
        name: s,
        containerName: matched?.name || '',
        ports: matched?.ports || (!hasParsed && idx === 0 ? `:${props.project.frontendPort}` : ''),
        state: matched?.state || '',
        status: matched?.status || '',
        health: matched?.health || ''
      };
    });
  } else if (containers.length > 0) {
    raw = containers.map((c) => ({
      name: c.service || c.name,
      containerName: c.name || '',
      ports: c.ports || '',
      state: c.state || '',
      status: c.status || '',
      health: c.health || ''
    }));
  }

  const preParsedDbs = props.project.databases || [];
  const orbProj = props.project.orbProjectName || '';
  return raw.map((item) => {
    const parsedMatch = parsedServices.find((p) => p.name === item.name);
    const hostPort = extractHostPort(item.ports) || parsedMatch?.ports?.[0]?.host || null;
    const matchedDb = preParsedDbs.find((d) => d.service === item.name);
    const dbInfo = matchedDb || detectDatabaseService(item.name, hostPort || 0, '', orbProj);
    return {
      ...item,
      hostPort,
      dbInfo,
      isRunning: isContainerRunning(item)
    };
  });
});

const detectedWebAdmin = computed(() => {
  const matchers = [
    { regex: /adminer/i, label: 'Adminer' },
    { regex: /pgadmin/i, label: 'pgAdmin' },
    { regex: /phpmyadmin/i, label: 'phpMyAdmin' }
  ];
  for (const svc of serviceList.value) {
    const sName = (svc.name || '').toLowerCase();
    for (const m of matchers) {
      if (m.regex.test(sName) && svc.hostPort) {
        return { name: svc.name, label: m.label, url: `http://localhost:${svc.hostPort}` };
      }
    }
  }
  return null;
});

function openWebAdmin(url) {
  if (!url) return;
  window.electronAPI?.openUrl ? window.electronAPI.openUrl(url) : window.open(url, '_blank');
}

const dbServices = computed(() => {
  const orbProj = props.project?.orbProjectName || '';
  if (props.project?.databases && props.project.databases.length > 0) {
    return props.project.databases.map((d) => ({ name: d.service, ...d }));
  }
  return serviceList.value
    .filter((svc) => svc.dbInfo && svc.dbInfo.isDb)
    .map((svc) => ({ name: svc.name, ...svc.dbInfo }));
});
</script>
