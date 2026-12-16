<template>
  <div v-if="show" class="bg-zinc-950 text-zinc-200 rounded-2xl p-3 text-xs font-mono border border-zinc-800 shadow-inner">
    <!-- Logs Control Bar (Single Clean Row + Optional Filter Row) -->
    <div class="flex flex-col space-y-2 pb-2 mb-2 border-b border-zinc-800/80 text-[11px]">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center space-x-2 min-w-0">
          <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span class="font-semibold text-zinc-200 font-sans shrink-0">实时日志</span>
          <button
            @click="toggleAutoFollow"
            :class="autoFollowLogs ? 'bg-emerald-950 text-emerald-300 border-emerald-700' : 'bg-zinc-900 text-zinc-400 border-zinc-700'"
            class="oil-btn px-2 py-0.5 rounded-full border text-[11px] font-sans font-medium flex items-center space-x-1 cursor-pointer shrink-0"
            title="开启/关闭自动跟随最新日志"
          >
            <span class="w-1.5 h-1.5 rounded-full" :class="autoFollowLogs ? 'bg-emerald-400' : 'bg-zinc-500'"></span>
            <span>{{ autoFollowLogs ? '追踪中' : '已暂停' }}</span>
          </button>
          <select
            v-if="serviceList.length > 0 && project.launchMode !== 'local'"
            v-model="logFilterService"
            class="bg-zinc-900 text-zinc-300 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-sans focus:outline-none focus:border-zinc-600 max-w-[110px]"
          >
            <option value="">{{ project.launchMode === 'hybrid' ? 'Dev 输出' : '全部服务' }}</option>
            <option v-for="svc in serviceList" :key="svc.name" :value="svc.name">
              {{ svc.name }}
            </option>
          </select>
        </div>

        <div class="flex items-center space-x-1 font-sans shrink-0">
          <button
            @click="showFilterBar = !showFilterBar"
            :class="(showFilterBar || logSearchQuery) ? 'bg-zinc-700 text-white' : 'bg-zinc-800 text-zinc-300 hover:text-white'"
            class="oil-btn px-2 py-0.5 rounded hover:bg-zinc-700 cursor-pointer flex items-center space-x-1"
            title="搜索关键字 / 调整行数 / 手动刷新"
          >
            <Search :size="11" />
            <span>筛选</span>
          </button>
          <button
            @click="clearLogs"
            class="oil-btn px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white cursor-pointer"
            title="清空当前屏幕日志"
          >
            清空
          </button>
          <button
            @click="copyLogs"
            class="oil-btn px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white cursor-pointer"
          >
            {{ copied ? '已复制' : '复制' }}
          </button>
          <button
            @click="exportLogs"
            class="oil-btn w-6 h-5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white cursor-pointer flex items-center justify-center"
            title="导出日志"
          >
            <Download :size="11" />
          </button>
        </div>
      </div>

      <!-- Optional Filter Bar (Keyword + Tail + Refresh) -->
      <div v-if="showFilterBar" class="flex items-center space-x-2 pt-1 font-sans">
        <div class="relative flex-1">
          <input
            type="text"
            v-model="logSearchQuery"
            placeholder="过滤关键字 (如 error, warn, port)..."
            class="w-full bg-zinc-900 text-zinc-200 border border-zinc-800 rounded px-2 py-1 pl-6 text-[11px] placeholder-zinc-500 focus:outline-none focus:border-zinc-600"
          />
          <Search :size="11" class="absolute left-2 top-1.5 text-zinc-500" />
        </div>

        <select
          v-model="logTail"
          class="bg-zinc-900 text-zinc-300 border border-zinc-800 rounded px-1.5 py-1 text-[11px] focus:outline-none"
        >
          <option :value="60">60 行</option>
          <option :value="120">120 行</option>
          <option :value="300">300 行</option>
          <option :value="600">600 行</option>
        </select>

        <button
          @click="fetchLogs"
          :disabled="loadingLogs"
          class="oil-btn px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white cursor-pointer flex items-center space-x-1 shrink-0"
        >
          <Loader2 v-if="loadingLogs" :size="11" class="animate-spin" />
          <RefreshCw v-else :size="11" />
          <span>刷新</span>
        </button>
      </div>
    </div>

    <!-- Output Log Lines Container -->
    <div
      ref="logContainerRef"
      class="max-h-64 min-h-[160px] overflow-y-auto overflow-x-auto text-[11px] leading-relaxed whitespace-pre font-mono select-text p-2.5 bg-black/60 rounded-xl"
    >
      <div v-if="loadingLogs && filteredLogLines.length === 0" class="text-zinc-500 py-4 text-center">正在抓取容器运行日志...</div>
      <div v-else-if="filteredLogLines.length === 0" class="text-zinc-500 py-4 text-center">暂无匹配的日志输出</div>
      <div
        v-for="(line, idx) in filteredLogLines"
        :key="idx"
        :class="getLineClass(line)"
        class="py-0.5 px-1 rounded transition-colors hover:bg-white/5"
        v-html="formatLine(line)"
      ></div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onUnmounted, nextTick } from 'vue';
import { RefreshCw, Loader2, Search, Download } from 'lucide-vue-next';
import { ansiToHtml } from '../../utils/ansiFormatter.js';

const props = defineProps({
  show: { type: Boolean, default: false },
  project: { type: Object, required: true },
  serviceList: { type: Array, default: () => [] },
  initialService: { type: String, default: '' }
});

const emit = defineEmits(['close']);

const isDevMode = computed(() => {
  const mode = props.project?.launchMode || (props.project?.composePath ? 'docker' : 'local');
  return mode === 'local' || mode === 'hybrid' || mode === 'docker-watch' || !props.project?.composePath;
});

const logsText = ref('');
const loadingLogs = ref(false);
const showFilterBar = ref(false);
const autoFollowLogs = ref(true);
const logFilterService = ref(props.initialService || '');
const logSearchQuery = ref('');
const logTail = ref(120);
const copied = ref(false);
const logContainerRef = ref(null);

let streamCleanup = null;
let pollTimer = null;
let pendingChunks = [];
let flushTimer = null;
const ansiCache = new Map();

function formatLine(line) {
  if (ansiCache.has(line)) {
    return ansiCache.get(line);
  }
  const html = ansiToHtml(line);
  if (ansiCache.size > 2500) {
    ansiCache.clear();
  }
  ansiCache.set(line, html);
  return html;
}

function clearLogs() {
  pendingChunks = [];
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  logsText.value = '';
}

function exportLogs() {
  if (!logsText.value) return;
  // Strip ANSI sequences when exporting plain log file
  const cleanLogs = logsText.value.replace(/\u001b\[[0-9;]*m/g, '');
  const blob = new Blob([cleanLogs], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${props.project.name || 'project'}-logs-${Date.now()}.log`;
  a.click();
  URL.revokeObjectURL(url);
}

async function copyLogs() {
  if (!logsText.value) return;
  try {
    const cleanLogs = logsText.value.replace(/\u001b\[[0-9;]*m/g, '');
    await navigator.clipboard.writeText(cleanLogs);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch (err) {
    console.error('Failed to copy logs:', err);
  }
}

function toggleAutoFollow() {
  autoFollowLogs.value = !autoFollowLogs.value;
  if (autoFollowLogs.value) {
    startAutoFollow();
  } else {
    stopAutoFollow();
  }
}

function startAutoFollow() {
  stopAutoFollow();
  if (props.show && (props.project?.status === 'running' || props.project?.status === 'starting')) {
    clearLogs();
    startStream();
  }
}

function stopAutoFollow() {
  stopStream();
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function attachPassiveStreamListener() {
  if (streamCleanup || !window.electronAPI?.onLogStreamData) return;
  streamCleanup = window.electronAPI.onLogStreamData((data) => {
    if (!data?.text) return;
    const matchById = data.projectId && data.projectId === props.project?.id;
    const matchByPath = props.project?.composePath && data.composePath === props.project.composePath;
    if (matchById || matchByPath) {
      queueLogChunk(data.text);
    }
  });
}

function startStream() {
  stopStream();
  if (!window.electronAPI || !props.project) return;

  attachPassiveStreamListener();

  if (window.electronAPI.startLogStream) {
    window.electronAPI.startLogStream(
      props.project.composePath || '',
      logTail.value,
      logFilterService.value,
      props.project.id
    );
  }
  if (!window.electronAPI.onLogStreamData) {
    fetchLogs();
    pollTimer = setInterval(fetchLogs, 3000);
  }
}

function stopStream() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushPendingChunks();
  if (streamCleanup) {
    streamCleanup();
    streamCleanup = null;
  }
  if (window.electronAPI?.stopLogStream && props.project?.composePath) {
    window.electronAPI.stopLogStream(props.project.composePath, props.project?.id || '');
  }
}

function queueLogChunk(chunk) {
  pendingChunks.push(chunk);
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushPendingChunks();
    }, 100);
  }
}

function flushPendingChunks() {
  if (pendingChunks.length === 0) return;
  const combined = pendingChunks.join('');
  pendingChunks = [];
  appendLogChunk(combined);
}

const LOG_PLACEHOLDERS = new Set([
  '容器暂无控制台日志输出',
  '暂无本地进程输出日志（请点击启动或重新构建）',
  '暂无日志输出'
]);

function appendLogChunk(chunk) {
  if (!logsText.value || LOG_PLACEHOLDERS.has(logsText.value.trim())) {
    logsText.value = chunk;
  } else {
    logsText.value += chunk;
    const lines = logsText.value.split('\n');
    if (lines.length > 2000) {
      logsText.value = lines.slice(lines.length - 2000).join('\n');
    }
  }

  if (autoFollowLogs.value) {
    nextTick(() => {
      if (logContainerRef.value) {
        logContainerRef.value.scrollTop = logContainerRef.value.scrollHeight;
      }
    });
  }
}

async function fetchLogs() {
  if (!window.electronAPI || !props.project) return;
  loadingLogs.value = true;
  try {
    const res = await window.electronAPI.getProjectLogs(
      props.project.composePath || '',
      logTail.value,
      logFilterService.value,
      props.project.id
    );
    if (res?.success) {
      logsText.value = res.logs || '暂无日志输出';
      if (autoFollowLogs.value) {
        nextTick(() => {
          if (logContainerRef.value) {
            logContainerRef.value.scrollTop = logContainerRef.value.scrollHeight;
          }
        });
      }
    }
  } catch (err) {
    logsText.value = `抓取日志失败: ${err.message}`;
  } finally {
    loadingLogs.value = false;
  }
}

const rawLines = computed(() => {
  if (!logsText.value) return [];
  return logsText.value.split('\n');
});

const filteredLogLines = computed(() => {
  const query = logSearchQuery.value.trim().toLowerCase();
  if (!query) return rawLines.value;
  return rawLines.value.filter((l) => l.toLowerCase().includes(query));
});

function getLineClass(line) {
  const lower = line.toLowerCase();
  if (lower.includes('error') || lower.includes('fail') || lower.includes('fatal') || lower.includes('exception')) {
    return 'text-rose-400 bg-rose-950/20';
  }
  if (lower.includes('warn')) {
    return 'text-amber-400 bg-amber-950/20';
  }
  if (lower.includes('ready') || lower.includes('started') || lower.includes('success') || lower.includes('listening')) {
    return 'text-emerald-400';
  }
  if (lower.includes('debug')) {
    return 'text-zinc-500';
  }
  return 'text-zinc-300';
}

function loadInitialLogs() {
  clearLogs();
  attachPassiveStreamListener();
  if (autoFollowLogs.value && (props.project?.status === 'running' || props.project?.status === 'starting')) {
    startStream();
  } else {
    fetchLogs();
  }
}

watch(
  () => props.show,
  (val) => {
    if (val) {
      loadInitialLogs();
    } else {
      stopAutoFollow();
    }
  },
  { immediate: true }
);

watch(
  () => props.project?.id,
  () => {
    if (props.show) {
      loadInitialLogs();
    }
  }
);

watch(
  () => [logFilterService.value, logTail.value],
  () => {
    if (props.show) {
      loadInitialLogs();
    }
  }
);

watch(
  () => props.initialService,
  (svc) => {
    if (svc !== undefined) {
      logFilterService.value = svc || '';
    }
  }
);

watch(
  () => props.project?.status,
  (newStatus, oldStatus) => {
    if (
      props.show &&
      autoFollowLogs.value &&
      (newStatus === 'running' || newStatus === 'starting') &&
      oldStatus !== 'running' &&
      oldStatus !== 'starting'
    ) {
      startStream();
    }
  }
);

onUnmounted(() => {
  stopAutoFollow();
});
</script>
