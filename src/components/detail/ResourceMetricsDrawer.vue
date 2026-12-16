<template>
  <div
    v-if="show"
    :class="embedded
      ? 'text-zinc-800 dark:text-zinc-100 text-xs space-y-2'
      : 'bg-zinc-50/90 dark:bg-zinc-900/95 text-zinc-800 dark:text-zinc-100 rounded-2xl p-3.5 text-xs border border-zinc-200/80 dark:border-zinc-800 shadow-sm'"
  >
    <div class="flex items-center justify-between pb-2 mb-2 border-b border-zinc-200/70 dark:border-zinc-800 text-[11px]">
      <div class="flex items-center space-x-2">
        <Activity class="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
        <span class="font-semibold text-zinc-800 dark:text-zinc-200">微服务容器资源消耗明细</span>
        <span v-if="projectStats" class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 border border-zinc-200/80 dark:border-zinc-700">
          总 CPU: {{ projectStats.totalCpu }} · 内存: {{ projectStats.totalMemMB }} MB
        </span>
      </div>
      <div class="flex items-center space-x-1.5">
        <button
          @click="$emit('refresh')"
          :disabled="loading"
          class="oil-btn px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700 cursor-pointer text-[11px] flex items-center space-x-1"
        >
          <RefreshCw class="w-3 h-3" :class="loading ? 'animate-spin' : ''" />
          <span>刷新</span>
        </button>
      </div>
    </div>

    <div v-if="!projectStats || !projectStats.containerStats || projectStats.containerStats.length === 0" class="text-zinc-500 dark:text-zinc-400 py-4 text-center">
      暂未检测到微服务容器实时资源消耗，请确保项目正在运行
    </div>
    <div v-else class="space-y-2">
      <div
        v-for="c in projectStats.containerStats"
        :key="c.name"
        class="bg-white dark:bg-zinc-950/70 p-2.5 rounded-xl border border-zinc-200/70 dark:border-zinc-800/80 flex flex-col space-y-2 shadow-2xs"
      >
        <div class="flex items-center justify-between">
          <span class="font-mono font-medium text-zinc-800 dark:text-zinc-200 truncate max-w-[280px]">{{ c.name }}</span>
          <button
            @click="$emit('exec-container', c.name)"
            class="oil-btn px-2 py-0.5 text-[11px] text-zinc-600 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded border border-zinc-200/80 dark:border-zinc-700/60 font-mono cursor-pointer flex items-center space-x-1"
            title="进入该微服务容器命令行"
          >
            <Terminal class="w-3 h-3" />
            <span>终端</span>
          </button>
        </div>

        <div class="grid grid-cols-2 gap-3 text-[11px] font-mono">
          <div class="space-y-1">
            <div class="flex items-center justify-between">
              <span class="text-zinc-500 dark:text-zinc-400">CPU</span>
              <span class="text-emerald-600 dark:text-emerald-400 font-semibold">{{ c.cpu }}</span>
            </div>
            <div class="h-1.5 w-full rounded-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden">
              <div
                class="h-full w-full origin-left rounded-full bg-emerald-500 transition-transform duration-300 ease-out"
                :style="{ transform: `scaleX(${Math.max(0.02, cpuPercent(c.cpu) / 100)})` }"
              ></div>
            </div>
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between">
              <span class="text-zinc-500 dark:text-zinc-400">MEM</span>
              <span class="text-sky-600 dark:text-sky-400 font-semibold truncate ml-2">{{ c.mem }}</span>
            </div>
            <div class="h-1.5 w-full rounded-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden">
              <div
                class="h-full w-full origin-left rounded-full bg-sky-500 transition-transform duration-300 ease-out"
                :style="{ transform: `scaleX(${Math.max(0.02, memPercent(c.mem) / 100)})` }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { Activity, RefreshCw, Terminal } from 'lucide-vue-next';

const props = defineProps({
  show: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false },
  projectStats: { type: Object, default: null },
  loading: { type: Boolean, default: false }
});

defineEmits(['close', 'refresh', 'exec-container']);

function cpuPercent(cpuStr) {
  const n = parseFloat(String(cpuStr || '0').replace('%', '')) || 0;
  return Math.min(100, Math.max(n > 0 ? 4 : 0, Math.round(n)));
}

function parseMemMB(memStr) {
  const s = String(memStr || '').trim();
  const val = parseFloat(s) || 0;
  if (s.endsWith('GiB') || s.endsWith('GB')) return val * 1024;
  if (s.endsWith('MiB') || s.endsWith('MB')) return val;
  if (s.endsWith('kiB') || s.endsWith('KiB') || s.endsWith('kB')) return val / 1024;
  return 0;
}

function memPercent(memStr) {
  const total = props.projectStats?.totalMemMB || 0;
  const mb = parseMemMB(memStr);
  if (total <= 0 || mb <= 0) return mb > 0 ? 12 : 0;
  return Math.min(100, Math.max(6, Math.round((mb / total) * 100)));
}
</script>
