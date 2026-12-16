<template>
  <header class="min-h-14 pt-5 pb-3 px-5 flex flex-wrap items-center justify-between gap-3 select-none window-drag z-30 shrink-0 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-[#f9faf9]/85 dark:bg-[#191e20]/85 backdrop-blur-xl">
    <div class="flex items-center gap-3 shrink-0">
      <h1 class="font-semibold text-xl tracking-tight">{{ workspaceTitle }}</h1>
      <button
        v-if="workspaceTitle !== '全部项目' && workspaceTitle !== '端口管理' && activeCount > 0"
        @click="$emit('sleep-all')"
        :disabled="sleepingAll"
        class="window-no-drag oil-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-zinc-200/70 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
        title="停止全部运行中的本地服务与容器"
      >
        <Loader2 v-if="sleepingAll" :size="10" class="animate-spin" />
        <Square v-else :size="10" class="fill-current" />
        <span>{{ sleepingAll ? '停止中...' : '全部停止' }}</span>
      </button>
    </div>

    <!-- Center: Search + Command Palette Trigger -->
    <div class="order-last basis-full max-w-[920px] mx-auto window-no-drag">
      <div class="capsule-dock rounded-xl px-3 py-2 flex items-center gap-2 transition-colors focus-within:ring-2 focus-within:ring-emerald-500/25 focus-within:bg-white dark:focus-within:bg-zinc-800">
        <Search :size="13" class="text-zinc-500 dark:text-zinc-400 shrink-0 pointer-events-none" />
        <input
          ref="searchInputRef"
          @keydown.enter="!$event.isComposing && $emit('submit-search')"

          type="text"
          :value="searchQuery"
          @input="$emit('update:searchQuery', $event.target.value)"
          :placeholder="searchPlaceholder"
          class="w-full bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-500 dark:placeholder-zinc-400 focus:outline-none cursor-text"
        />
        <button
          v-if="searchQuery"
          @click="$emit('update:searchQuery', '')"
          class="oil-btn text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 rounded-full w-4 h-4 flex items-center justify-center cursor-pointer"
          title="清空搜索"
        >
          <X :size="12" />
        </button>
        <button
          @click="$emit('open-command-palette')"
          class="cmdk-trigger oil-btn px-1.5 py-0.5 rounded-md bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-zinc-200/80 dark:border-zinc-700 text-[11px] font-mono text-zinc-600 dark:text-zinc-300 shrink-0 cursor-pointer"
          title="打开全局命令面板 (⌘K)"
        >
          ⌘K
        </button>
      </div>
    </div>

    <!-- Right: Add Project + Tools Menu -->
    <div class="flex items-center gap-2 shrink-0 relative window-no-drag">
      <button
        v-if="showAddProject"
        @click="$emit('add-project')"
        class="oil-btn px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white rounded-full text-xs font-medium shadow-xs flex items-center gap-1 cursor-pointer"
        title="添加本地目录或 Docker Compose 项目"
      >
        <Plus :size="13" />
        <span>添加项目</span>
      </button>

      <div class="relative">
        <button
          ref="toolsBtnRef"
          @click.stop="showToolsMenu = !showToolsMenu"
          class="tools-menu-trigger oil-btn px-2.5 py-1.5 rounded-full text-xs font-medium bg-white/80 hover:bg-white dark:bg-zinc-800/80 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center gap-1.5 cursor-pointer relative"
          title="工具与工作台设置"
          :aria-expanded="showToolsMenu"
        >
          <SlidersHorizontal :size="13" />
          <span>工具</span>
          <span
            v-if="hasConflict"
            class="w-2 h-2 rounded-full bg-amber-500"
            title="检测到端口冲突"
          ></span>
        </button>

        <div
          @click.stop
          :data-open="showToolsMenu ? 'true' : 'false'"
          :aria-hidden="!showToolsMenu"
          class="oil-popover-panel absolute right-0 mt-2 w-52 bg-white dark:bg-[#1c1c1e] border border-zinc-200/90 dark:border-zinc-700/80 rounded-2xl shadow-xl p-1.5 text-xs text-zinc-700 dark:text-zinc-200 z-50"
        >
            <button
              @click="pickTool('open-ports')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span class="flex items-center gap-2">
                <Network :size="13" class="text-zinc-500 dark:text-zinc-400" />
                <span>本机端口监控</span>
              </span>
              <span
                v-if="hasConflict"
                class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 text-[11px] font-medium"
              >
                冲突
              </span>
            </button>

            <button
              @click="pickTool('clean-cache')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
            >
              <HardDrive :size="13" class="text-zinc-500 dark:text-zinc-400" />
              <span>清理 Docker 磁盘空间</span>
            </button>

            <div class="h-px bg-zinc-200/70 dark:bg-zinc-800 my-1"></div>

            <button
              @click="pickTool('export-config')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
            >
              <Download :size="13" class="text-zinc-500 dark:text-zinc-400" />
              <span>导出工作台配置</span>
            </button>

            <button
              @click="pickTool('import-config')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
            >
              <Upload :size="13" class="text-zinc-500 dark:text-zinc-400" />
              <span>导入工作台配置</span>
            </button>

            <div class="h-px bg-zinc-200/70 dark:bg-zinc-800 my-1"></div>

            <button
              @click="pickTool('toggle-theme')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span class="flex items-center gap-2">
                <Sun v-if="isDark" :size="13" class="text-amber-400" />
                <Moon v-else :size="13" class="text-zinc-500" />
                <span>{{ isDark ? '切换浅色外观' : '切换深色外观' }}</span>
              </span>
            </button>

            <button
              @click="pickTool('open-settings')"
              class="oil-btn w-full px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
            >
              <Settings :size="13" class="text-zinc-500 dark:text-zinc-400" />
              <span>偏好设置</span>
            </button>
        </div>
      </div>
    </div>
  </header>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import {
  Search,
  X,
  Plus,
  Square,
  Loader2,
  SlidersHorizontal,
  Network,
  HardDrive,
  Download,
  Upload,
  Sun,
  Moon,
  Settings
} from 'lucide-vue-next';

defineProps({
  workspaceTitle: { type: String, default: '启动台' },
  showAddProject: { type: Boolean, default: true },
  searchQuery: { type: String, default: '' },
  searchPlaceholder: { type: String, default: '搜索项目、端口或标签...' },
  activeCount: { type: Number, default: 0 },
  hasConflict: { type: Boolean, default: false },
  sleepingAll: { type: Boolean, default: false },
  isDark: { type: Boolean, default: false }
});

const emit = defineEmits([
  'submit-search',
  'update:searchQuery',
  'sleep-all',
  'add-project',
  'import-project',
  'open-command-palette',
  'open-ports',
  'clean-cache',
  'export-config',
  'import-config',
  'toggle-theme',
  'open-settings'
]);

const searchInputRef = ref(null);
const toolsBtnRef = ref(null);
const showToolsMenu = ref(false);

function pickTool(eventName) {
  showToolsMenu.value = false;
  emit(eventName);
}

function focusSearch() {
  if (searchInputRef.value) {
    searchInputRef.value.focus();
    searchInputRef.value.select();
  }
}

function handleDocumentClick() {
  if (showToolsMenu.value) {
    showToolsMenu.value = false;
  }
}

function handleKeyDown(e) {
  if (e.key === 'Escape' && showToolsMenu.value) {
    showToolsMenu.value = false;
    toolsBtnRef.value?.focus();
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick);
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  document.removeEventListener('click', handleDocumentClick);
  window.removeEventListener('keydown', handleKeyDown);
});

defineExpose({ focusSearch });
</script>
