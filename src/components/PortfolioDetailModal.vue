<template>
  <div
    class="fixed inset-0 z-40 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4 select-none window-no-drag"
    @click.self="$emit('close')"
  >
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="`${item?.name || '项目'} 详情`"
      class="oil-modal-card bg-white dark:bg-[#18181b] rounded-3xl shadow-[0_24px_70px_rgba(0,0,0,0.3)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.75)] border border-zinc-200/90 dark:border-zinc-700/80 p-5 w-[580px] max-w-[94vw] max-h-[84vh] flex flex-col overflow-hidden text-zinc-800 dark:text-zinc-100 relative"
    >
      <!-- Close Button -->
      <button
        @click="$emit('close')"
        class="oil-btn absolute top-4 right-4 text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100 w-7 h-7 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer z-10"
        title="关闭 (Esc)"
      >
        <X :size="15" />
      </button>

      <!-- Header -->
      <div class="shrink-0 mb-3">
        <div class="flex items-start gap-3 pr-8 mb-3">
          <!-- Clickable Icon -->
          <div
            @click="showIconPicker = true"
            class="w-12 h-12 flex items-center justify-center text-white shrink-0 relative group cursor-pointer"
            :class="isNativeAppIcon ? '' : 'squircle icon-gloss-light overflow-hidden'"
            :style="{ background: displayGradient }"
            title="更换项目图标"
          >
            <img
              v-if="item.customIcon"
              :src="item.customIcon"
              alt=""
              class="w-full h-full select-none pointer-events-none"
              :class="isNativeAppIcon ? 'object-contain scale-[1.18]' : 'object-cover'"
            />
            <span v-else-if="item.customEmoji" class="text-2xl select-none">
              {{ item.customEmoji }}
            </span>
            <TechIcon v-else :name="effectiveTech" :size="24" />
            <div class="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
              <Camera :size="14" />
            </div>
          </div>

          <!-- Title, Kind & Description -->
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 min-w-0">
              <input
                v-if="isEditingName"
                ref="nameInputRef"
                v-model="editedName"
                @blur="saveName"
                @keydown.enter="saveName"
                @keydown.esc="isEditingName = false"
                type="text"
                class="flex-1 min-w-0 text-sm font-bold text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-lg border border-emerald-500 outline-none"
              />
              <button
                v-else
                @click="startEditName"
                class="group text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer flex items-center gap-1 text-left"
                title="点击修改名称"
              >
                <span class="truncate">{{ item.name }}</span>
                <Pencil :size="11" class="text-zinc-400 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
              </button>

              <span class="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0" :class="kindBadgeClass">
                {{ kindLabel }}
              </span>

              <span class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                {{ effectiveTech }}
              </span>
            </div>

            <input
              v-if="isEditingDesc"
              ref="descInputRef"
              v-model="editedDesc"
              @blur="saveDesc"
              @keydown.enter="saveDesc"
              @keydown.esc="isEditingDesc = false"
              type="text"
              placeholder="输入项目说明..."
              class="mt-1 w-full text-xs text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-lg border border-emerald-500 outline-none"
            />
            <p
              v-else
              @click="startEditDesc"
              class="text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5 cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-200"
              title="点击修改简介"
            >
              {{ item.description || '点击添加项目简介...' }}
            </p>
          </div>
        </div>

        <!-- Primary Action + Quick Utilities -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap">
            <!-- Service Actions -->
            <template v-if="kind === 'service'">
              <button
                v-if="isStarting || item.status === 'starting'"
                disabled
                class="px-3.5 py-1.5 bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 font-medium rounded-xl text-xs flex items-center gap-1.5 cursor-not-allowed"
              >
                <Loader2 :size="13" class="animate-spin" />
                <span>启动中...</span>
              </button>
              <template v-else-if="item.status === 'running'">
                <button
                  v-if="item.frontendUrl"
                  @click="$emit('open-url', item.frontendUrl)"
                  class="oil-btn px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Globe :size="13" />
                  <span>打开网页</span>
                </button>
                <button
                  v-if="showBackendPortBadge(item, mainEntryPort)"
                  type="button"
                  @click="copyUrl(`http://localhost:${item.backendPort}`, '后端地址')"
                  title="复制后端地址"
                  class="oil-btn rounded-md bg-zinc-200/70 px-1.5 py-1 text-[11px] font-mono text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-700/70 dark:text-zinc-200 cursor-pointer"
                >后端 :{{ item.backendPort }}</button>
                <button
                  @click="$emit('stop-item', item)"
                  :disabled="isStopping"
                  class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
                >
                  <Square :size="11" class="fill-current" />
                  <span>{{ isStopping ? '停止中...' : '停止' }}</span>
                </button>
              </template>
              <button
                v-else
                @click="$emit('start-item', item)"
                class="oil-btn px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Play :size="12" class="fill-current" />
                <span>一键启动</span>
              </button>

              <button
                v-if="item.linkedProjectId && !item.linkedMissing"
                @click="$emit('open-in-launcher', item.linkedProjectId)"
                class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
                title="跳转到启动台管理日志、环境变量与数据库"
              >
                <Rocket :size="12" />
                <span>在启动台管理</span>
              </button>
            </template>

            <!-- App Actions -->
            <template v-else-if="kind === 'app'">
              <button
                @click="$emit('launch-app', item)"
                class="oil-btn px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Play :size="12" class="fill-current" />
                <span>打开软件</span>
              </button>
              <button
                v-if="item.status === 'running'"
                @click="$emit('stop-item', item)"
                :disabled="isStopping"
                class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
              >
                <Square :size="11" class="fill-current" />
                <span>停止进程</span>
              </button>
            </template>

            <!-- GitHub Actions -->
            <template v-else>
              <button
                v-if="item.githubUrl"
                @click="$emit('open-url', item.githubUrl)"
                class="oil-btn px-3.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink :size="12" />
                <span>在 GitHub 打开</span>
              </button>
              <button
                v-if="item.githubUrl"
                @click="copyUrl(item.githubUrl)"
                class="oil-btn px-2.5 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Copy :size="12" />
                <span>复制链接</span>
              </button>
              <button
                v-if="item.githubUrl"
                @click="refreshGitHubMeta"
                :disabled="refreshingMeta"
                class="oil-btn px-2.5 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw :size="12" :class="{ 'animate-spin': refreshingMeta }" />
                <span>刷新仓库信息</span>
              </button>
            </template>

            <button
              v-if="!(item.linkedProjectId && !item.linkedMissing)"
              @click="handleAddToLauncherClick"
              class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-emerald-50 dark:bg-zinc-800 dark:hover:bg-emerald-950/40 text-zinc-700 hover:text-emerald-700 dark:text-zinc-200 dark:hover:text-emerald-300 font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
              title="将该项目添加到「启动台」进行启停与日志管理"
            >
              <Rocket :size="12" />
              <span>加入启动台</span>
            </button>
            <button
              v-else-if="kind !== 'service'"
              @click="$emit('open-in-launcher', item.linkedProjectId)"
              class="oil-btn px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 font-medium rounded-xl text-xs flex items-center gap-1 cursor-pointer"
              title="跳转到启动台管理日志、环境变量与数据库"
            >
              <Rocket :size="12" />
              <span>在启动台管理</span>
            </button>
          </div>

          <!-- Quick Tools -->
          <div class="flex items-center gap-1">
            <button
              v-if="item.githubUrl && kind !== 'github'"
              @click="$emit('open-url', item.githubUrl)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="打开 GitHub 仓库"
            >
              <GitBranch :size="13" />
            </button>
            <button
              v-if="item.homepageUrl"
              @click="$emit('open-url', item.homepageUrl)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="打开项目主页"
            >
              <Globe :size="13" />
            </button>
            <button
              v-if="item.projectDir"
              @click="$emit('open-editor', item.projectDir)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="在编辑器打开"
            >
              <Code2 :size="13" />
            </button>
            <button
              v-if="item.projectDir"
              @click="$emit('open-terminal', item.projectDir)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="在终端中打开"
            >
              <Terminal :size="13" />
            </button>
            <button
              v-if="item.projectDir || item.appPath"
              @click="$emit('show-finder', item.projectDir || item.appPath)"
              class="oil-btn w-8 h-8 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer"
              title="在访达中显示"
            >
              <Folder :size="13" />
            </button>
            <button
              @click="$emit('toggle-pin', item)"
              :class="item.pinned ? 'bg-amber-500 text-white' : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'"
              class="oil-btn w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
              :title="item.pinned ? '取消置顶' : '置顶'"
            >
              <Pin :size="13" />
            </button>
          </div>
        </div>
      </div>

      <!-- Detail Tabs (All Project Kinds) -->
      <div
        class="shrink-0 mb-2.5 inline-flex self-start items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200/70 dark:border-zinc-700/60 gap-1"
      >
        <button
          @click="activeDetailTab = 'readme'"
          :class="activeDetailTab === 'readme'
            ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
          class="px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <BookOpen :size="12" />
          <span>项目介绍</span>
        </button>
        <button
          @click="activeDetailTab = 'config'"
          :class="activeDetailTab === 'config'
            ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
          class="px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <SlidersHorizontal :size="12" />
          <span>{{ kind === 'github' ? '仓库配置与标签' : '配置与标签' }}</span>
        </button>
      </div>

      <!-- Scrollable Details & Editable Config -->
      <div class="flex-1 overflow-y-auto pr-1 space-y-3 border-t border-zinc-200/70 dark:border-zinc-800 pt-3">
        <!-- GitHub Stats Summary -->
        <div
          v-if="item.repoMeta && (item.repoMeta.fullName || item.repoMeta.stars > 0)"
          class="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/70 flex items-center justify-between text-xs"
        >
          <span class="font-mono text-zinc-700 dark:text-zinc-200">{{ item.repoMeta.fullName }}</span>
          <div class="flex items-center gap-3 text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
            <span v-if="item.repoMeta.language">{{ item.repoMeta.language }}</span>
            <span>★ {{ item.repoMeta.stars || 0 }}</span>
            <span v-if="item.repoMeta.forks">Forks {{ item.repoMeta.forks }}</span>
          </div>
        </div>

        <!-- Project Introduction / README View -->
        <div
          v-if="activeDetailTab === 'readme'"
          class="rounded-2xl bg-zinc-50/80 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-700/60 overflow-hidden"
        >
          <div class="px-3.5 py-2 border-b border-zinc-200/70 dark:border-zinc-700/60 flex items-center justify-between gap-2 bg-white/60 dark:bg-zinc-900/40">
            <div class="flex items-center gap-2 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              <FileText :size="12" class="text-zinc-500" />
              <span>{{ readmeSource === 'manual' ? '项目介绍 (Markdown)' : 'README.md' }}</span>
              <span v-if="readmeSource === 'manual'" class="px-1.5 py-0.5 rounded bg-indigo-500/10 text-[10px] text-indigo-700 dark:text-indigo-300">
                自定义
              </span>
              <span v-else-if="readmeSource === 'local'" class="px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[10px] text-zinc-500 dark:text-zinc-400">
                本地目录
              </span>
              <span v-else-if="readmeCached" class="px-1.5 py-0.5 rounded bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-400">
                已本地缓存
              </span>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                v-if="!isEditingReadme"
                @click="startEditReadme"
                class="oil-btn px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center gap-1 cursor-pointer"
                title="编辑项目介绍 (Markdown)"
              >
                <Pencil :size="11" />
                <span>编辑</span>
              </button>
              <button
                v-if="!isEditingReadme && readmeContent"
                @click="copyReadme"
                class="oil-btn px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center gap-1 cursor-pointer"
                title="复制介绍原文"
              >
                <Copy :size="11" />
                <span>复制</span>
              </button>
              <button
                v-if="!isEditingReadme && (item.githubUrl || item.projectDir)"
                @click="fetchReadme({ force: true })"
                :disabled="loadingReadme"
                class="oil-btn px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="重新读取 README 并更新本地缓存"
              >
                <RefreshCw :size="11" :class="{ 'animate-spin': loadingReadme }" />
                <span>刷新</span>
              </button>
            </div>
          </div>

          <div v-if="isEditingReadme" class="p-3.5 space-y-2.5">
            <textarea
              ref="readmeTextareaRef"
              v-model="editedReadme"
              rows="10"
              placeholder="# 项目介绍&#10;&#10;支持 Markdown 语法，可记录项目用途、使用说明、常用命令或备注..."
              class="w-full p-3 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono leading-relaxed text-zinc-800 dark:text-zinc-100 outline-none focus:border-emerald-500 resize-y select-text"
            />
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-zinc-400">支持 Markdown 语法，保存后自动缓存至本地</span>
              <div class="flex items-center gap-1.5">
                <button
                  @click="isEditingReadme = false"
                  class="oil-btn px-3 py-1.5 rounded-xl bg-zinc-200/70 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs font-medium cursor-pointer"
                >
                  取消
                </button>
                <button
                  @click="saveEditedReadme"
                  :disabled="savingReadme"
                  class="oil-btn px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {{ savingReadme ? '保存中...' : '保存介绍' }}
                </button>
              </div>
            </div>
          </div>

          <div v-else-if="loadingReadme && !readmeContent" class="py-10 px-4 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 :size="18" class="animate-spin text-emerald-500" />
            <span>正在加载项目介绍...</span>
          </div>

          <div
            v-else-if="readmeContent"
            @click="handleReadmeClick"
            v-html="renderedReadmeHtml"
            class="p-4 select-text readme-body"
          />

          <div v-else class="py-8 px-4 flex flex-col items-center justify-center gap-2.5 text-center">
            <p class="text-xs text-zinc-500 dark:text-zinc-400">
              {{ readmeError || '暂无项目介绍，可编写 Markdown 说明或从仓库同步' }}
            </p>
            <div class="flex items-center gap-2 flex-wrap justify-center">
              <button
                @click="startEditReadme"
                class="oil-btn px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Pencil :size="11" />
                <span>编写介绍</span>
              </button>
              <button
                v-if="item.githubUrl || item.projectDir"
                @click="fetchReadme({ force: true })"
                class="oil-btn px-3 py-1.5 rounded-xl bg-zinc-200/80 hover:bg-zinc-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-[11px] font-medium cursor-pointer"
              >
                重新获取
              </button>
              <button
                v-if="item.githubUrl"
                @click="$emit('open-url', item.githubUrl)"
                class="oil-btn px-3 py-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11px] font-medium cursor-pointer"
              >
                在 GitHub 查看
              </button>
            </div>
          </div>
        </div>

        <!-- Editable Metadata Fields -->
        <div
          v-if="activeDetailTab === 'config'"
          class="p-3.5 rounded-2xl bg-zinc-50/80 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-700/60 space-y-2.5 text-xs"
        >
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">项目分类</label>
              <select
                v-model="form.kind"
                @change="commitField('kind')"
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none"
              >
                <option value="service">可启动项目</option>
                <option value="app">桌面软件 (.app / 客户端)</option>
                <option value="github">GitHub 仓库</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">技术栈标签</label>
              <input
                v-model="form.tech"
                @blur="commitField('tech')"
                @keydown.enter="commitField('tech')"
                type="text"
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div v-if="form.kind === 'app' || form.appPath">
            <label class="block text-[11px] text-zinc-500 mb-1">macOS 应用程序路径 (.app)</label>
            <div class="flex gap-1.5">
              <input
                v-model="form.appPath"
                @blur="commitField('appPath')"
                @keydown.enter="commitField('appPath')"
                type="text"
                placeholder="/Applications/AppName.app"
                class="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
              <button
                @click="reselectMacApp"
                class="oil-btn px-2.5 py-1.5 rounded-lg bg-zinc-200/70 hover:bg-zinc-200 dark:bg-zinc-700 text-xs cursor-pointer shrink-0"
              >
                选择 .app
              </button>
            </div>
          </div>

          <div>
            <label class="block text-[11px] text-zinc-500 mb-1">本地项目目录</label>
            <div class="flex gap-1.5">
              <input
                v-model="form.projectDir"
                @blur="commitField('projectDir')"
                @keydown.enter="commitField('projectDir')"
                type="text"
                placeholder="/Users/.../project"
                class="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
              <button
                @click="reselectProjectDir"
                class="oil-btn px-2.5 py-1.5 rounded-lg bg-zinc-200/70 hover:bg-zinc-200 dark:bg-zinc-700 text-xs cursor-pointer shrink-0"
              >
                选择目录
              </button>
            </div>
          </div>

          <div v-if="form.kind === 'app'">
            <label class="block text-[11px] text-zinc-500 mb-1">本地启动命令 (未绑定 .app 时可用)</label>
            <input
              v-model="form.launchCommand"
              @blur="commitField('launchCommand')"
              @keydown.enter="commitField('launchCommand')"
              type="text"
              placeholder="如 npm run dev / cargo tauri dev"
              class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
            />
          </div>

          <PortConfiguration
            v-if="form.kind === 'service'"
            ref="portConfiguration"
            :key="item.id"
            :item="item"
            :projects="projects"
            :portfolio-items="portfolioItems"
            :linked="Boolean(item.linkedProjectId && !item.linkedMissing)"
            :save="updates => saveConfig({ id: item.id, updates })"
          />

          <div v-if="form.kind === 'service' && !item.linkedProjectId" class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">启动命令</label>
              <input
                v-model="form.devCommand"
                @blur="commitField('devCommand')"
                @keydown.enter="commitField('devCommand')"
                type="text"
                placeholder="pnpm dev"
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">访问地址</label>
              <input
                v-model="form.frontendUrl"
                @blur="commitField('frontendUrl')"
                @keydown.enter="commitField('frontendUrl')"
                type="text"
                placeholder="自动使用项目入口"
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
            </div>
            <LocalLaunchSettings
              class="col-span-2"
              :project="item"
              @update="emit('update-item', { id: item.id, updates: $event })"
            />
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">GitHub 仓库链接</label>
              <input
                v-model="form.githubUrl"
                @blur="commitField('githubUrl')"
                @keydown.enter="commitField('githubUrl')"
                type="text"
                placeholder="https://github.com/owner/repo"
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label class="block text-[11px] text-zinc-500 mb-1">主页 / 演示地址</label>
              <input
                v-model="form.homepageUrl"
                @blur="commitField('homepageUrl')"
                @keydown.enter="commitField('homepageUrl')"
                type="text"
                placeholder="https://..."
                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-mono outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        <!-- Custom Tags -->
        <div
          v-if="activeDetailTab === 'config'"
          class="p-3.5 rounded-2xl bg-zinc-50/80 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-700/60 space-y-2 text-xs"
        >
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-zinc-500">项目标签</span>
            <div class="flex items-center gap-1">
              <input
                v-model="newTag"
                @keydown.enter="addTag"
                type="text"
                placeholder="新增标签..."
                class="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[11px] w-24 outline-none focus:border-emerald-500"
              />
              <button
                @click="addTag"
                class="oil-btn px-2 py-0.5 rounded-lg bg-zinc-200/80 dark:bg-zinc-700 text-[11px] cursor-pointer"
              >
                添加
              </button>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span v-if="!item.tags || item.tags.length === 0" class="text-[11px] text-zinc-400">暂无标签</span>
            <span
              v-for="tag in item.tags || []"
              :key="tag"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700 text-[11px]"
            >
              <span>#{{ tag }}</span>
              <button @click="removeTag(tag)" class="text-zinc-400 hover:text-rose-500 cursor-pointer">
                <X :size="10" />
              </button>
            </span>
          </div>
        </div>
      </div>

      <!-- Footer Danger Zone -->
      <div class="mt-3 pt-3 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs shrink-0">
        <span class="text-[11px] text-zinc-500 dark:text-zinc-400">
          仅从「全部项目」移除，不会删除启动台配置或本地文件
        </span>
        <button
          @click="handleRemoveClick"
          :class="confirmRemove ? 'bg-rose-600 text-white' : 'bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 dark:text-rose-400'"
          class="oil-btn px-3 py-1.5 rounded-xl font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Trash2 :size="12" />
          <span>{{ confirmRemove ? '再次点击确认移除' : '从全部项目移除' }}</span>
        </button>
      </div>

      <IconPickerModal
        v-if="showIconPicker"
        :project="item"
        @close="showIconPicker = false"
        @save="handleSaveIcon"
      />
    </div>
  </div>
</template>

<script setup>
import LocalLaunchSettings from './LocalLaunchSettings.vue';
import PortConfiguration from './PortConfiguration.vue';
import { endpointPort, showBackendPortBadge } from '../utils/portConfiguration.js';
import { ref, computed, watch, nextTick } from 'vue';
import {
  X,
  Camera,
  Pencil,
  Loader2,
  Globe,
  Square,
  Play,
  Rocket,
  ExternalLink,
  Copy,
  RefreshCw,
  GitBranch,
  Code2,
  Terminal,
  Folder,
  Pin,
  Trash2,
  BookOpen,
  SlidersHorizontal,
  FileText
} from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import IconPickerModal from './IconPickerModal.vue';
import { getTechGradient } from '../utils/techPresets.js';
import { renderMarkdownToHtml } from '../utils/markdownRenderer.js';

const props = defineProps({
  item: { type: Object, required: true },
  projects: { type: Array, default: () => [] },
  portfolioItems: { type: Array, default: () => [] },
  saveConfig: { type: Function, required: true },
  focusPorts: Boolean,
  isStarting: { type: Boolean, default: false },
  isStopping: { type: Boolean, default: false }
});

const emit = defineEmits([
  'close',
  'start-item',
  'stop-item',
  'launch-app',
  'open-url',
  'open-editor',
  'open-terminal',
  'show-finder',
  'toggle-pin',
  'update-item',
  'remove-item',
  'open-in-launcher',
  'add-to-launcher',
  'notify'
]);

const mainEntryPort = computed(() => endpointPort(props.item.frontendUrl));
const portConfiguration = ref(null);
watch([portConfiguration, () => props.focusPorts], ([section, focus]) => {
  if (focus) section?.$el.scrollIntoView({ block: 'start' });
}, { flush: 'post' });

const showIconPicker = ref(false);
const isEditingName = ref(false);
const isEditingDesc = ref(false);
const editedName = ref('');
const editedDesc = ref('');
const nameInputRef = ref(null);
const descInputRef = ref(null);
const confirmRemove = ref(false);
const refreshingMeta = ref(false);
const loadingReadme = ref(false);
const readmeError = ref('');
const readmeContent = ref('');
const readmeSource = ref('');
const readmeCached = ref(false);
const isEditingReadme = ref(false);
const editedReadme = ref('');
const savingReadme = ref(false);
const readmeTextareaRef = ref(null);
const activeDetailTab = ref('readme');
const newTag = ref('');

const form = ref({
  kind: 'service',
  tech: '',
  appPath: '',
  projectDir: '',
  launchCommand: '',
  devCommand: '',
  frontendUrl: '',
  githubUrl: '',
  homepageUrl: ''
});

function syncFormFromItem(it) {
  if (!it) return;
  form.value = {
    kind: it.kind || 'service',
    tech: it.tech || '',
    appPath: it.appPath || '',
    projectDir: it.projectDir || '',
    launchCommand: it.launchCommand || '',
    devCommand: it.devCommand || '',
    frontendUrl: it.frontendUrl || '',
    githubUrl: it.githubUrl || '',
    homepageUrl: it.homepageUrl || ''
  };
}

watch(
  [() => props.item?.id, () => props.item?.updatedAt],
  ([newId], [oldId]) => {
    syncFormFromItem(props.item);
    if (newId !== oldId) {
      confirmRemove.value = false;
      isEditingReadme.value = false;
      readmeError.value = '';
      readmeContent.value = props.item?.readme || '';
      readmeSource.value = props.item?.readmeSource || '';
      readmeCached.value = Boolean(props.item?.hasReadmeCache || props.item?.readme);
      activeDetailTab.value = 'readme';
      if (!readmeContent.value) {
        fetchReadme({ silent: true, force: false });
      }
    }
  },
  { immediate: true }
);

const renderedReadmeHtml = computed(() => {
  if (!readmeContent.value) return '';
  return renderMarkdownToHtml(readmeContent.value, {
    githubUrl: props.item.githubUrl || '',
    defaultBranch: props.item.repoMeta?.defaultBranch || 'main'
  });
});

const kind = computed(() => props.item.kind || 'service');
const effectiveTech = computed(() => {
  if (props.item.customTech) return props.item.customTech;
  if (props.item.tech) return props.item.tech;
  if (kind.value === 'github') return 'GitHub';
  if (kind.value === 'app') return 'macOS App';
  return 'Docker';
});
const isNativeAppIcon = computed(() => kind.value === 'app' && Boolean(props.item.customIcon) && !props.item.customBgGradient);
const displayGradient = computed(() => {
  if (props.item.customBgGradient) return props.item.customBgGradient;
  if (isNativeAppIcon.value) return 'transparent';
  return getTechGradient(effectiveTech.value);
});

const kindLabel = computed(() => {
  if (kind.value === 'app') return '软件';
  if (kind.value === 'github') return 'GitHub';
  return '可启动';
});

const kindBadgeClass = computed(() => {
  if (kind.value === 'app') return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
  if (kind.value === 'github') return 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300';
  return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
});

function startEditName() {
  editedName.value = props.item.name || '';
  isEditingName.value = true;
  nextTick(() => nameInputRef.value?.focus());
}

function saveName() {
  isEditingName.value = false;
  const trimmed = editedName.value.trim();
  if (trimmed && trimmed !== props.item.name) {
    emit('update-item', { id: props.item.id, updates: { name: trimmed } });
  }
}

function startEditDesc() {
  editedDesc.value = props.item.description || '';
  isEditingDesc.value = true;
  nextTick(() => descInputRef.value?.focus());
}

function saveDesc() {
  isEditingDesc.value = false;
  const trimmed = editedDesc.value.trim();
  if (trimmed !== (props.item.description || '')) {
    emit('update-item', { id: props.item.id, updates: { description: trimmed } });
  }
}

function commitField(field) {
  const nextVal = String(form.value[field] || '').trim();
  if (nextVal !== String(props.item[field] || '')) {
    emit('update-item', { id: props.item.id, updates: field === 'frontendUrl' ? { frontendUrl: nextVal, frontendUrlSource: 'user' } : { [field]: nextVal } });
  }
}

async function reselectMacApp() {
  if (!window.electronAPI?.pickMacApp) return;
  const res = await window.electronAPI.pickMacApp();
  if (!res || res.canceled || res.error) return;
  form.value.appPath = res.appPath;
  const updates = { appPath: res.appPath };
  if (res.iconDataUrl && !props.item.customIcon) {
    updates.customIcon = res.iconDataUrl;
  }
  emit('update-item', { id: props.item.id, updates });
}

async function reselectProjectDir() {
  if (!window.electronAPI?.pickPortfolioDirectory) return;
  const id = props.item.id;
  try {
    const res = await window.electronAPI.pickPortfolioDirectory();
    if (res?.error) throw new Error(res.error);
    if (!res || res.canceled || !res.dirPath || props.item.id !== id) return;
    const updates = { projectDir: res.dirPath };
    if (res.githubUrl && !props.item.githubUrl) updates.githubUrl = res.githubUrl;
    if (await props.saveConfig({ id, updates }) && props.item.id === id) syncFormFromItem(props.item);
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: err.message || '无法重选项目目录' });
  }
}

async function fetchReadme({ silent = false, force = false } = {}) {
  if (!window.electronAPI?.fetchGitHubReadme) return;
  if (force && !props.item?.githubUrl && !props.item?.projectDir) return;
  const targetId = props.item.id;
  loadingReadme.value = true;
  readmeError.value = '';
  try {
    const res = await window.electronAPI.fetchGitHubReadme({
      itemId: targetId,
      force,
      url: props.item.githubUrl || '',
      projectDir: props.item.projectDir || '',
      defaultBranch: props.item.repoMeta?.defaultBranch || '',
      preferLocal: (props.item.kind || 'service') !== 'github'
    });
    if (props.item?.id !== targetId) return;
    if (res?.ok && res.content) {
      readmeContent.value = res.content;
      readmeSource.value = res.source || 'github';
      readmeCached.value = true;
    } else {
      readmeError.value = res?.error || '未能获取 README';
      if (!silent) {
        emit('notify', { icon: '⚠️', msg: readmeError.value });
      }
    }
  } catch (err) {
    readmeError.value = err?.message || '拉取 README 失败';
    if (!silent) {
      emit('notify', { icon: '⚠️', msg: readmeError.value });
    }
  } finally {
    loadingReadme.value = false;
  }
}

function startEditReadme() {
  editedReadme.value = readmeContent.value || '';
  isEditingReadme.value = true;
  nextTick(() => readmeTextareaRef.value?.focus());
}

async function saveEditedReadme() {
  const nextText = editedReadme.value;
  if (!window.electronAPI?.savePortfolioReadme) {
    readmeContent.value = nextText;
    readmeSource.value = nextText.trim() ? 'manual' : '';
    readmeCached.value = Boolean(nextText.trim());
    isEditingReadme.value = false;
    return;
  }
  savingReadme.value = true;
  try {
    const res = await window.electronAPI.savePortfolioReadme({
      itemId: props.item.id,
      content: nextText,
      source: 'manual'
    });
    if (res?.success) {
      readmeContent.value = nextText.trim() ? nextText : '';
      readmeSource.value = nextText.trim() ? 'manual' : '';
      readmeCached.value = Boolean(nextText.trim());
      isEditingReadme.value = false;
      emit('notify', { icon: '✨', msg: nextText.trim() ? '项目介绍已保存' : '项目介绍已清空' });
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '保存项目介绍失败' });
    }
  } finally {
    savingReadme.value = false;
  }
}

function handleReadmeClick(event) {
  const link = event.target?.closest?.('a[data-external-href]');
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute('data-external-href');
  if (href) {
    emit('open-url', href);
  }
}

function copyReadme() {
  if (!readmeContent.value) return;
  navigator.clipboard?.writeText(readmeContent.value).then(() => {
    emit('notify', { icon: '📋', msg: '已复制 README 原文' });
  }).catch(() => {});
}

async function refreshGitHubMeta() {
  if (!window.electronAPI?.fetchGitHubRepo || !props.item.githubUrl) return;
  refreshingMeta.value = true;
  try {
    const [res] = await Promise.all([
      window.electronAPI.fetchGitHubRepo(props.item.githubUrl),
      fetchReadme({ silent: true, force: true })
    ]);
    if (res?.ok && res.data) {
      emit('update-item', {
        id: props.item.id,
        updates: {
          repoMeta: res.data.repoMeta,
          description: props.item.description || res.data.description,
          homepageUrl: props.item.homepageUrl || res.data.homepageUrl
        }
      });
      emit('notify', { icon: res.fallback ? '⚠️' : '✨', msg: res.fallback ? '无法拉取公开仓库最新信息' : 'GitHub 仓库信息已刷新' });
    }
  } finally {
    refreshingMeta.value = false;
  }
}

function addTag() {
  const val = newTag.value.trim();
  if (!val) return;
  const cur = Array.isArray(props.item.tags) ? [...props.item.tags] : [];
  if (!cur.includes(val)) {
    cur.push(val);
    emit('update-item', { id: props.item.id, updates: { tags: cur } });
  }
  newTag.value = '';
}

function removeTag(tag) {
  const cur = Array.isArray(props.item.tags) ? props.item.tags.filter((t) => t !== tag) : [];
  emit('update-item', { id: props.item.id, updates: { tags: cur } });
}

function copyUrl(url, label = 'GitHub 链接') {
  if (!url) return;
  navigator.clipboard?.writeText(url).then(() => {
    emit('notify', { icon: '📋', msg: `已复制 ${label}` });
  }).catch(() => {});
}

function handleSaveIcon(updates) {
  showIconPicker.value = false;
  emit('update-item', { id: props.item.id, updates });
}

function handleRemoveClick() {
  if (!confirmRemove.value) {
    confirmRemove.value = true;
    return;
  }
  emit('remove-item', props.item.id);
}

function handleAddToLauncherClick() {
  const hasLocalTarget = Boolean(
    (form.value.projectDir || props.item.projectDir || '').trim() ||
    (form.value.appPath || props.item.appPath || '').trim() ||
    (props.item.composePath || '').trim()
  );
  if (!hasLocalTarget) {
    activeDetailTab.value = 'config';
    emit('notify', { icon: '📁', msg: '请先选择本地项目目录或 .app 应用，即可加入启动台' });
    return;
  }
  emit('add-to-launcher', props.item);
}
</script>
