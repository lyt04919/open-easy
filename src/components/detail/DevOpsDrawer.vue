<template>
  <div v-if="show" class="space-y-3">
    <div
      :class="embedded
        ? 'pt-3 border-t border-zinc-200/70 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 text-xs'
        : 'bg-zinc-50/90 dark:bg-zinc-900/95 text-zinc-800 dark:text-zinc-100 rounded-2xl p-3.5 text-xs border border-zinc-200/80 dark:border-zinc-800 shadow-sm'"
    >
      <div class="flex items-center justify-between pb-2 mb-2.5 border-b border-zinc-200/70 dark:border-zinc-800 text-[11px]">
        <div class="flex items-center space-x-2">
          <Wrench class="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />
          <span class="font-semibold text-zinc-800 dark:text-zinc-200">Docker Compose 高级运维指令</span>
        </div>
        <button
          @click="toggleComposePreview"
          class="oil-btn px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200/80 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 text-[11px] font-medium flex items-center space-x-1 cursor-pointer"
        >
          <FileCode2 class="w-3 h-3" />
          <span>{{ showCompose ? '收起 Compose 配置' : '查看 compose.yml' }}</span>
        </button>
      </div>

      <div class="grid grid-cols-3 gap-2">
        <!-- 1. Rebuild -->
        <button
          @click="$emit('rebuild')"
          :disabled="operating"
          class="flex flex-col items-center justify-center p-2.5 rounded-xl bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700/80 border border-zinc-200/80 dark:border-zinc-700/70 text-zinc-700 dark:text-zinc-200 oil-btn cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
          title="执行 docker compose up -d --build，重新编译变更源码"
        >
          <Hammer class="w-4 h-4 mb-1 text-zinc-600 dark:text-zinc-300 group-hover:scale-110 transition-transform" />
          <span class="font-semibold text-[11px]">重新构建</span>
          <span class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono">up --build</span>
        </button>

        <!-- 2. Pull -->
        <button
          @click="$emit('pull')"
          :disabled="operating"
          class="flex flex-col items-center justify-center p-2.5 rounded-xl bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700/80 border border-zinc-200/80 dark:border-zinc-700/70 text-zinc-700 dark:text-zinc-200 oil-btn cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
          title="执行 docker compose pull，拉取各微服务最新基础镜像"
        >
          <Download class="w-4 h-4 mb-1 text-zinc-600 dark:text-zinc-300 group-hover:scale-110 transition-transform" />
          <span class="font-semibold text-[11px]">更新镜像</span>
          <span class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono">pull</span>
        </button>

        <!-- 3. Reset Data Volumes with 3-second two-step confirmation -->
        <button
          @click="handleResetClick"
          :disabled="operating"
          :class="confirmReset ? 'bg-rose-600 hover:bg-rose-500 border-rose-500 ring-2 ring-rose-500/35 text-white' : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200'"
          class="flex flex-col items-center justify-center p-2.5 rounded-xl border oil-btn cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
          :title="confirmReset ? '请在 3 秒内再次点击以确认清空所有数据卷！' : '执行 docker compose down -v && up -d，清空脏数据卷重新初始化'"
        >
          <AlertTriangle v-if="confirmReset" class="w-4 h-4 mb-1" />
          <RotateCcw v-else class="w-4 h-4 mb-1 group-hover:scale-110 transition-transform" />
          <span class="font-semibold text-[11px]">
            {{ confirmReset ? '确认清空数据卷？' : '重置数据卷' }}
          </span>
          <span class="text-[11px] mt-0.5 font-mono opacity-85">
            {{ confirmReset ? '3 秒内再次点击' : 'down -v' }}
          </span>
        </button>
      </div>

      <!-- Compose YAML Source Preview -->
      <div v-if="showCompose" class="mt-3 pt-3 border-t border-zinc-200/70 dark:border-zinc-800 space-y-2">
        <div class="flex items-center justify-between text-[11px]">
          <span class="font-mono text-zinc-500 dark:text-zinc-400 truncate max-w-[340px]" :title="composePath">
            {{ composePath }}
          </span>
          <button
            @click="openInIde"
            class="oil-btn px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center space-x-1 cursor-pointer"
          >
            <ExternalLink class="w-3 h-3" />
            <span>在 IDE 编辑</span>
          </button>
        </div>
        <pre class="max-h-48 overflow-auto p-2.5 rounded-xl bg-zinc-950 text-emerald-300 font-mono text-[11px] leading-relaxed select-text border border-zinc-800">{{ loadingCompose ? '正在读取配置文件...' : (composeContent || '未能读取配置文件') }}</pre>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, onUnmounted } from 'vue';
import { Wrench, Hammer, Download, RotateCcw, AlertTriangle, FileCode2, ExternalLink } from 'lucide-vue-next';

const props = defineProps({
  show: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false },
  operating: { type: Boolean, default: false },
  composePath: { type: String, default: '' }
});

const emit = defineEmits(['close', 'rebuild', 'pull', 'reset-volumes']);

const confirmReset = ref(false);
let confirmTimer = null;
const showCompose = ref(false);
const loadingCompose = ref(false);
const composeContent = ref('');

function handleResetClick() {
  if (confirmReset.value) {
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmReset.value = false;
    emit('reset-volumes');
  } else {
    confirmReset.value = true;
    confirmTimer = setTimeout(() => {
      confirmReset.value = false;
    }, 3000);
  }
}

async function toggleComposePreview() {
  showCompose.value = !showCompose.value;
  if (showCompose.value && props.composePath && window.electronAPI?.getComposeContent) {
    loadingCompose.value = true;
    try {
      const res = await window.electronAPI.getComposeContent(props.composePath);
      composeContent.value = res?.content || '';
    } finally {
      loadingCompose.value = false;
    }
  }
}

async function openInIde() {
  if (props.composePath && window.electronAPI?.openComposeFile) {
    await window.electronAPI.openComposeFile(props.composePath);
  }
}

watch(
  () => props.composePath,
  () => {
    composeContent.value = '';
    if (showCompose.value) {
      showCompose.value = false;
    }
  }
);

onUnmounted(() => {
  if (confirmTimer) clearTimeout(confirmTimer);
});
</script>
