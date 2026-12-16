<template>
  <div
    class="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-center justify-center p-4 select-none window-no-drag"
    @click.self="$emit('close')"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="可视化 Docker 空间清理"
      class="oil-modal-card bg-white dark:bg-[#18181b] rounded-3xl shadow-[0_25px_80px_rgba(0,0,0,0.35)] border border-zinc-200/90 dark:border-zinc-700/80 p-6 w-full max-w-[520px] text-zinc-800 dark:text-zinc-100 relative"
    >
      <button
        @click="$emit('close')"
        class="oil-btn absolute top-4 right-4 text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 w-7 h-7 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        aria-label="关闭窗口"
      >
        <X class="w-4 h-4" />
      </button>

      <!-- Header -->
      <div class="flex items-center space-x-3 mb-4 pr-8">
        <div class="w-9 h-9 rounded-xl bg-zinc-900 dark:bg-emerald-600 text-white flex items-center justify-center shadow-sm">
          <HardDrive class="w-4 h-4" />
        </div>
        <div>
          <h2 class="text-sm font-bold text-zinc-900 dark:text-zinc-100">可视化 Docker 空间清理</h2>
          <p class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            查看镜像、容器、构建缓存与数据卷的磁盘占用并按需回收空间
          </p>
        </div>
      </div>

      <!-- Loading -->
      <div v-if="loading" class="py-10 flex flex-col items-center justify-center text-zinc-500 dark:text-zinc-400 space-y-2 text-xs">
        <RefreshCw class="w-5 h-5 animate-spin text-emerald-500" />
        <span>正在分析 Docker 磁盘占用 (docker system df)...</span>
      </div>

      <!-- Error / Offline -->
      <div v-else-if="loadError" class="py-8 text-center space-y-2 text-xs">
        <AlertTriangle class="w-6 h-6 text-amber-500 mx-auto" />
        <p class="text-zinc-600 dark:text-zinc-300 font-medium">{{ loadError }}</p>
        <button
          @click="fetchUsage"
          class="oil-btn px-3 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer"
        >
          重试检测
        </button>
      </div>

      <!-- Disk Usage Checklist -->
      <div v-else class="space-y-2">
        <label
          v-for="item in items"
          :key="item.key"
          class="flex items-center justify-between p-3 rounded-2xl border transition-colors cursor-pointer"
          :class="selected[item.key]
            ? (item.key === 'volumes' ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800' : 'bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-400/70 dark:border-emerald-700')
            : 'bg-zinc-50/80 dark:bg-zinc-800/40 border-zinc-200/70 dark:border-zinc-700/60 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'"
        >
          <div class="flex items-start space-x-3 min-w-0 pr-3">
            <input
              type="checkbox"
              v-model="selected[item.key]"
              class="mt-0.5 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
            />
            <div class="min-w-0">
              <div class="flex items-center space-x-2">
                <span class="text-xs font-bold text-zinc-800 dark:text-zinc-100">{{ item.label }}</span>
                <span
                  v-if="item.key === 'volumes'"
                  class="px-1.5 py-0.5 rounded text-[11px] leading-none font-semibold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                >
                  高风险
                </span>
                <span class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                  {{ item.active }}/{{ item.totalCount }} 活跃
                </span>
              </div>
              <p class="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{{ item.desc }}</p>
            </div>
          </div>

          <div class="text-right shrink-0 font-mono">
            <div class="text-xs font-bold text-zinc-800 dark:text-zinc-100">{{ item.reclaimable }}</div>
            <div class="text-[11px] text-zinc-500 dark:text-zinc-400">可回收 / 共 {{ item.size }}</div>
          </div>
        </label>
      </div>

      <!-- Footer -->
      <div class="mt-5 pt-3 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between">
        <button
          @click="fetchUsage"
          :disabled="loading || pruning"
          class="oil-btn text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 flex items-center space-x-1 cursor-pointer"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" />
          <span>刷新分析</span>
        </button>

        <div class="flex items-center space-x-2">
          <button
            @click="$emit('close')"
            class="oil-btn px-3.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer"
          >
            取消
          </button>
          <button
            @click="runPrune"
            :disabled="loading || pruning || !hasSelection"
            class="px-4 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shadow-xs oil-btn cursor-pointer flex items-center space-x-1.5"
          >
            <Trash2 class="w-3.5 h-3.5" />
            <span>{{ pruning ? '正在清理...' : '清理所选资源' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { HardDrive, RefreshCw, AlertTriangle, Trash2, X } from 'lucide-vue-next';

const emit = defineEmits(['close', 'pruned', 'notify']);

const loading = ref(true);
const pruning = ref(false);
const loadError = ref('');
const items = ref([]);
const selected = ref({
  images: true,
  buildCache: true,
  containers: true,
  volumes: false
});

const hasSelection = computed(() => Object.values(selected.value).some(Boolean));

async function fetchUsage() {
  if (!window.electronAPI?.getDockerDiskUsage) {
    loading.value = false;
    loadError.value = '当前环境不支持磁盘空间分析';
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    const res = await window.electronAPI.getDockerDiskUsage();
    if (res && res.success) {
      items.value = res.items || [];
    } else {
      loadError.value = res?.error || '未能获取 Docker 磁盘占用情况';
    }
  } catch (err) {
    loadError.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function runPrune() {
  if (!window.electronAPI?.pruneDockerResources || pruning.value) return;
  pruning.value = true;
  try {
    const payload = JSON.parse(JSON.stringify(selected.value));
    const res = await window.electronAPI.pruneDockerResources(payload);
    if (res && res.success) {
      emit('notify', { icon: '✨', msg: res.summary ? `清理完成：${res.summary}` : 'Docker 空间清理完成' });
      emit('pruned');
      emit('close');
    } else {
      emit('notify', { icon: '⚠️', msg: res?.error || '清理失败' });
    }
  } catch (err) {
    emit('notify', { icon: '⚠️', msg: `清理异常: ${err.message}` });
  } finally {
    pruning.value = false;
  }
}

onMounted(() => {
  fetchUsage();
});
</script>
