<template>
  <div class="w-full flex flex-col space-y-3.5 pb-12 select-none">
    <!-- 1. Compact Header & Control Bar -->
    <div class="launcher-surface rounded-2xl px-4 py-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <!-- Left: Title & Live Status -->
      <div class="flex items-center space-x-3">
        <div class="w-9 h-9 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 flex items-center justify-center shadow-xs shrink-0">
          <Plug class="w-4 h-4" />
        </div>
        <div>
          <div class="flex items-center flex-wrap gap-2">
            <h2 class="text-sm font-bold text-zinc-900 dark:text-zinc-100 tracking-tight">本机端口管理</h2>
            <span class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700">
              {{ devCount }} 个开发服务 · 共 {{ portsList.length }} 端口
            </span>
            <button
              v-if="conflictCount > 0"
              @click="handleKillAllConflicts"
              class="oil-btn px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500 hover:bg-amber-600 text-white shadow-2xs flex items-center space-x-1.5 cursor-pointer"
              title="一键释放所有阻塞项目的冲突端口"
            >
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span>{{ conflictCount }} 个冲突 · 点击全部释放</span>
            </button>
          </div>
          <p class="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
            自动过滤系统噪音进程，点击端口号可快速复制地址，点击行可展开完整启动命令
          </p>
        </div>
      </div>

      <!-- Right: Segmented Category Tabs + Refresh -->
      <div class="flex flex-wrap items-center gap-2">
        <!-- Segmented Tabs -->
        <div class="flex items-center space-x-0.5 p-1 bg-zinc-100/90 dark:bg-zinc-800/90 rounded-xl text-xs border border-zinc-200/60 dark:border-zinc-700/60">
          <button
            @click="activeCategory = 'dev'"
            :class="activeCategory === 'dev' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="px-2.5 py-1 rounded-lg oil-btn text-[11px] cursor-pointer"
          >
            开发与项目 ({{ devCount }})
          </button>

          <button
            @click="activeCategory = 'conflict'"
            :class="activeCategory === 'conflict' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="px-2.5 py-1 rounded-lg oil-btn flex items-center space-x-1.5 text-[11px] cursor-pointer"
          >
            <span v-if="conflictCount > 0" class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
            <span>冲突 ({{ conflictCount }})</span>
          </button>

          <button
            @click="activeCategory = 'system'"
            :class="activeCategory === 'system' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="px-2.5 py-1 rounded-lg oil-btn text-[11px] cursor-pointer"
          >
            系统与应用 ({{ systemGroupCount }})
          </button>

          <button
            @click="activeCategory = 'all'"
            :class="activeCategory === 'all' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="px-2.5 py-1 rounded-lg oil-btn text-[11px] cursor-pointer"
          >
            全部 ({{ portsList.length }})
          </button>
        </div>

        <!-- Refresh Button -->
        <button
          @click="loadPorts"
          :disabled="loading"
          class="oil-btn px-2.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center space-x-1 text-xs cursor-pointer border border-zinc-200/80 dark:border-zinc-700 font-medium"
          title="重新扫描本机监听端口"
        >
          <RefreshCw class="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" :class="loading ? 'animate-spin' : ''" />
          <span class="text-[11px]">{{ loading ? '扫描中' : '刷新' }}</span>
        </button>
      </div>
    </div>

    <div v-if="conflictCount && activeCategory !== 'conflict'" class="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
      <span>{{ conflictSummary }}</span>
      <button @click="activeCategory = 'conflict'" class="shrink-0 rounded-lg px-2 py-1 font-semibold cursor-pointer hover:bg-black/5 dark:hover:bg-white/10">查看冲突</button>
    </div>

    <!-- 2. High-Density Native Table List -->
    <div class="launcher-surface rounded-2xl shadow-xs overflow-hidden">
      <!-- Loading State -->
      <div v-if="loading && portsList.length === 0" class="py-20 flex flex-col items-center justify-center text-zinc-500 dark:text-zinc-400 space-y-2.5">
        <Loader2 class="animate-spin h-6 w-6 text-zinc-600 dark:text-zinc-300" />
        <span class="text-xs font-medium">正在扫描本机 LISTEN 端口并解析服务归属...</span>
      </div>

      <!-- Empty State -->
      <div v-else-if="displayedRows.length === 0" class="py-16 px-6 flex flex-col items-center justify-center text-zinc-500 dark:text-zinc-400 text-xs text-center space-y-2">
        <CheckCircle2 v-if="activeCategory === 'conflict'" class="w-7 h-7 text-emerald-500 mb-0.5" />
        <Search v-else class="w-7 h-7 text-zinc-500 dark:text-zinc-400 mb-0.5" />
        <span class="font-bold text-xs text-zinc-800 dark:text-zinc-200">
          {{
            activeCategory === 'conflict'
              ? '当前没有任何项目端口冲突'
              : activeCategory === 'dev' && !searchQuery
                ? '当前没有运行中的本地开发服务或数据库'
                : '未检索到符合条件的占用端口'
          }}
        </span>
        <span class="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-sm">
          {{
            activeCategory === 'conflict'
              ? '所有已停止项目的端口均处于空闲状态，可随时启动项目'
              : activeCategory === 'dev' && !searchQuery
                ? 'macOS 系统服务与桌面应用已自动归类至「系统与应用」标签页'
                : '可在顶部搜索框调整关键词或切换分类标签'
          }}
        </span>
        <div class="flex items-center space-x-2 mt-1">
          <button
            v-if="searchQuery"
            @click="$emit('update:searchQuery', '')"
            class="oil-btn px-3 py-1 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium cursor-pointer"
          >
            清空搜索词
          </button>
          <button
            v-if="activeCategory === 'dev' && portsList.length > 0"
            @click="activeCategory = 'system'"
            class="oil-btn px-3 py-1 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium cursor-pointer"
          >
            查看系统与应用端口 ({{ systemGroupCount }})
          </button>
        </div>
      </div>

      <!-- Table Header + Rows -->
      <div v-else>
        <!-- Column Headers (Responsive Grid for Tight Window Alignment) -->
        <div class="grid grid-cols-[76px_minmax(130px,1.15fr)_minmax(0,1fr)_auto] items-center gap-3 px-4 sm:px-5 py-2 bg-zinc-100/70 dark:bg-zinc-800/60 border-b border-zinc-200/70 dark:border-zinc-800 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 tracking-wide">
          <div>监听端口</div>
          <div>服务与类型</div>
          <div>工作目录 / 进程 PID</div>
          <div class="text-right min-w-[148px]">快捷操作</div>
        </div>

        <!-- Rows List -->
        <div class="divide-y divide-zinc-200/60 dark:divide-zinc-800/70">
          <div
            v-for="row in displayedRows"
            :key="row.rowKey"
            class="transition-colors group"
            :class="[
              row.isConflict
                ? 'bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-50/80 dark:hover:bg-amber-950/30'
                : 'hover:bg-zinc-50/90 dark:hover:bg-zinc-800/40'
            ]"
          >
            <!-- Main Compact Single Line -->
            <div
              class="grid grid-cols-[76px_minmax(130px,1.15fr)_minmax(0,1fr)_auto] items-center gap-3 px-4 sm:px-5 py-2.5 text-xs cursor-pointer"
              @click="toggleExpand(row.rowKey)"
            >
              <!-- Col 1: Port Badges -->
              <div class="flex flex-wrap items-center gap-1" @click.stop>
                <button
                  v-for="pNum in row.ports"
                  :key="pNum"
                  @click="copyPortAddress(pNum)"
                  class="px-2 py-0.5 rounded-lg font-mono font-bold text-xs whitespace-nowrap shrink-0 oil-btn cursor-pointer flex items-center space-x-1 shadow-2xs"
                  :class="[
                    row.isConflict
                      ? 'bg-amber-500 hover:bg-amber-600 text-white'
                      : row.category === 'project'
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : row.category === 'dev'
                          ? 'bg-zinc-900 hover:bg-zinc-700 text-white dark:bg-zinc-100 dark:hover:bg-zinc-300 dark:text-zinc-900'
                          : 'bg-zinc-200/80 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300'
                  ]"
                  :title="`点击复制 localhost:${pNum}`"
                >
                  <span>:{{ pNum }}</span>
                </button>
              </div>

              <!-- Col 2: Service Name + Subtitle + Status Tag -->
              <div class="min-w-0 pr-1">
                <div class="flex items-center space-x-1.5">
                  <span class="font-bold text-zinc-900 dark:text-zinc-100 truncate text-[13px]">{{ row.command }}</span>
                  <span v-if="row.portRole" class="shrink-0 text-[11px] text-zinc-600 dark:text-zinc-300">{{ row.portRole }}</span>
                  <!-- Conflict / Project / Service Type Badge -->
                  <span
                    v-if="row.isConflict"
                    class="px-1.5 py-0.5 rounded text-[11px] leading-none font-semibold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 shrink-0 whitespace-nowrap"
                  >
                    冲突: {{ row.projectName }}
                  </span>
                  <span
                    v-else-if="row.category === 'project'"
                    class="px-1.5 py-0.5 rounded text-[11px] leading-none font-semibold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 shrink-0 whitespace-nowrap"
                  >
                    {{ row.projectName }}
                  </span>
                  <span
                    v-else-if="row.serviceType"
                    class="px-1.5 py-0.5 rounded text-[11px] leading-none font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200/70 dark:border-zinc-700/70 shrink-0 whitespace-nowrap"
                  >
                    {{ row.serviceType }}
                  </span>
                </div>
                <div v-if="row.subtitle" class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate font-mono mt-0.5">
                  {{ row.subtitle }}
                </div>
              </div>

              <!-- Col 3: Working Directory & PID -->
              <div class="min-w-0 flex flex-col justify-center overflow-hidden">
                <div
                  v-if="row.displayCwd"
                  class="text-xs font-mono text-zinc-700 dark:text-zinc-300 truncate hover:underline cursor-pointer"
                  @click.stop="openFinder(row.cwd)"
                  :title="`在访达中打开: ${row.cwd}`"
                >
                  {{ row.displayCwd }}
                </div>
                <div class="flex items-center space-x-1.5 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                  <span>PID {{ row.pid }}</span>
                  <span v-if="row.ports.length > 1">· {{ row.ports.length }} 个端口</span>
                  <span class="text-zinc-300 dark:text-zinc-600">·</span>
                  <span class="hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors">
                    {{ expandedKeys.has(row.rowKey) ? '收起详情' : '命令详情' }}
                  </span>
                </div>
              </div>

              <!-- Col 4: Action Buttons -->
              <div class="flex items-center justify-end space-x-1.5 shrink-0" @click.stop>
                <!-- Action A: Open (打开) for Web HTTP -->
                <button
                  v-if="row.protocol === 'http'"
                  @click="openUrl(`http://localhost:${row.port}`)"
                  class="oil-btn h-7 px-2.5 justify-center rounded-lg bg-zinc-100/90 hover:bg-zinc-200 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center space-x-1 shadow-2xs"
                  :title="`在浏览器打开 http://localhost:${row.port}`"
                >
                  <ExternalLink class="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                  <span>打开</span>
                </button>

                <!-- Action B: Copy (复制) for DB or Other -->
                <button
                  v-else
                  @click="copyPortAddress(row.port)"
                  class="oil-btn h-7 px-2.5 justify-center rounded-lg bg-zinc-100/90 hover:bg-zinc-200 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center space-x-1 shadow-2xs"
                  :title="`复制连接地址 localhost:${row.port}`"
                >
                  <Copy class="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                  <span>复制</span>
                </button>

                <!-- Action C: Reveal in Finder (目录) -->
                <button
                  v-if="row.cwd"
                  @click="openFinder(row.cwd)"
                  class="oil-btn h-7 px-2.5 justify-center rounded-lg bg-zinc-100/90 hover:bg-zinc-200 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center space-x-1 shadow-2xs"
                  :title="`在访达中定位目录: ${row.cwd}`"
                >
                  <FolderOpen class="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                  <span>目录</span>
                </button>

                <!-- Action D: Release (释放) or System Protected -->
                <span
                  v-if="row.isProtected && !row.isConflict"
                  class="h-7 px-2.5 rounded-lg bg-zinc-100/70 dark:bg-zinc-800/50 text-zinc-500 dark:text-zinc-400 text-xs font-medium whitespace-nowrap shrink-0 border border-zinc-200/60 dark:border-zinc-700/60 select-none flex items-center justify-center"
                  title="系统核心守护进程或容器引擎内部通信端口，受防误杀保护"
                >
                  系统保护
                </span>
                <button
                  v-else
                  @click="handleKillPort(row)"
                  :disabled="killingPort === row.port"
                  class="oil-btn h-7 px-2.5 justify-center rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center space-x-1 shadow-2xs"
                  :class="[
                    confirmKillKey === row.rowKey
                      ? 'bg-rose-600 hover:bg-rose-500 text-white border border-rose-500 ring-2 ring-rose-500/35'
                      : row.isConflict
                        ? 'bg-amber-600 hover:bg-amber-500 text-white border border-amber-600'
                        : 'bg-zinc-100/90 hover:bg-rose-50 dark:bg-zinc-800/90 dark:hover:bg-rose-950/60 text-zinc-700 hover:text-rose-600 dark:text-zinc-200 dark:hover:text-rose-300 border border-zinc-200/80 dark:border-zinc-700 hover:border-rose-200 dark:hover:border-rose-800'
                  ]"
                  :title="confirmKillKey === row.rowKey ? '3 秒内再次点击以确认终止进程' : `终止进程 ${row.command} (PID: ${row.pid}) 并释放端口`"
                >
                  <Loader2 v-if="killingPort === row.port" class="animate-spin w-3.5 h-3.5 shrink-0" />
                  <Power v-else class="w-3.5 h-3.5 shrink-0" />
                  <span>{{ killingPort === row.port ? '释放中' : (confirmKillKey === row.rowKey ? '确认释放' : '释放') }}</span>
                </button>
              </div>
            </div>

            <!-- Collapsible Drawer: Full Command Line & CWD (Only shown when clicked) -->
            <div
              v-if="expandedKeys.has(row.rowKey)"
              class="px-5 py-3 bg-zinc-100/70 dark:bg-zinc-900/60 border-t border-zinc-200/60 dark:border-zinc-800 text-[11px] font-mono space-y-1.5"
            >
              <div class="flex items-start justify-between gap-4">
                <div class="text-zinc-700 dark:text-zinc-300 break-all select-all">
                  <span class="text-zinc-500 dark:text-zinc-400 select-none mr-1.5 font-bold">$</span>{{ row.fullCommand || row.command }}
                </div>
                <button
                  @click="copyText(row.fullCommand || row.command, `cmd_${row.rowKey}`)"
                  class="oil-btn px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 text-[11px] shrink-0 whitespace-nowrap cursor-pointer"
                >
                  {{ copiedKey === `cmd_${row.rowKey}` ? '已复制命令' : '复制启动命令' }}
                </button>
              </div>
              <div v-if="row.cwd" class="flex items-center space-x-2 text-zinc-600 dark:text-zinc-400">
                <span class="text-zinc-500 dark:text-zinc-400 select-none">完整工作目录:</span>
                <span class="select-all cursor-pointer hover:underline" @click="openFinder(row.cwd)">{{ row.cwd }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Plug,
  RefreshCw,
  Loader2,
  CheckCircle2,
  Search,
  ExternalLink,
  Copy,
  FolderOpen,
  Power
} from 'lucide-vue-next';
import { collectOccupiedPorts } from '../../shared/portConflictPlanner.js';
import { bindingPorts } from '../utils/portConfiguration.js';

const props = defineProps({
  initialCategory: { type: String, default: 'dev' },
  projects: { type: Array, default: () => [] },
  portfolioItems: { type: Array, default: () => [] },
  searchQuery: {
    type: String,
    default: ''
  }
});

const emit = defineEmits(['notify', 'update:searchQuery', 'ports-updated']);

const loading = ref(false);
const portsList = ref([]);
const activeCategory = ref(props.initialCategory); // 'dev' | 'conflict' | 'system' | 'all'
const killingPort = ref(null);
const confirmKillKey = ref('');
let confirmKillTimer = null;
const copiedKey = ref('');
const expandedKeys = ref(new Set());

async function loadPorts() {
  if (loading.value) return;
  loading.value = true;
  try {
    if (window.electronAPI?.listAllPorts) {
      const list = await window.electronAPI.listAllPorts();
      portsList.value = Array.isArray(list) ? list : [];
      emit('ports-updated', portsList.value);
    }
  } catch (err) {
    emit('notify', { icon: '!', msg: `加载端口列表失败: ${err.message}` });
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  loadPorts();
});

const conflictCount = computed(() => {
  return portsList.value.filter((p) => p.isConflict).length;
});

const conflictSummary = computed(() => {
  const conflict = portsList.value.find(port => port.isConflict);
  if (!conflict) return '';
  const affected = conflict.projectName ? `，影响 ${conflict.projectName}` : '';
  const more = conflictCount.value > 1 ? ` · 共 ${conflictCount.value} 处冲突` : '';
  return `端口 ${conflict.port} 被 ${conflict.command || '本机进程'} 占用${affected}${more}`;
});

const devCount = computed(() => {
  return portsList.value.filter((p) => p.category === 'dev' || p.category === 'project' || p.isConflict).length;
});

// Count of unique PIDs in system category
const systemGroupCount = computed(() => {
  const sysItems = portsList.value.filter((p) => p.category === 'system' && !p.isConflict);
  const pids = new Set(sysItems.map((i) => i.pid));
  return pids.size;
});

// Group system processes by PID so multi-port apps (WeChat, rapportd, ControlCenter) don't spam 5 rows
const displayedRows = computed(() => {
  const configured = collectOccupiedPorts(props.projects, props.portfolioItems);
  const listed = new Map([...props.portfolioItems, ...props.projects].map((item) => [item.id, bindingPorts(item)]));
  let list = portsList.value.map((row) => {
    // Keep the main-process owner/classification. Use the same configured
    // bindings only to annotate the role of an already attributed port.
    const roles = new Set((configured.get(row.port) || [])
      .filter((owner) => owner.name === row.projectName && listed.get(owner.id)?.includes(row.port))
      .map(({ role }) => ({ frontend: '前端', backend: '后端' })[role]).filter(Boolean));
    return { ...row, portRole: [...roles].join(' / ') };
  });

  // 1. Category Filter
  if (activeCategory.value === 'conflict') {
    list = list.filter((p) => p.isConflict);
  } else if (activeCategory.value === 'dev') {
    list = list.filter((p) => p.category === 'dev' || p.category === 'project' || p.isConflict);
  } else if (activeCategory.value === 'system') {
    list = list.filter((p) => p.category === 'system' && !p.isConflict);
  }

  // 2. Search Query Filter
  const q = props.searchQuery.trim().toLowerCase();
  if (q) {
    const cleanQ = q.replace(/^:/, '');
    list = list.filter(
      (p) =>
        String(p.port).includes(cleanQ) ||
        String(p.pid ?? '').includes(cleanQ) ||
        (p.command && p.command.toLowerCase().includes(q)) ||
        (p.subtitle && p.subtitle.toLowerCase().includes(q)) ||
        (p.serviceType && p.serviceType.toLowerCase().includes(q)) ||
        (p.fullCommand && p.fullCommand.toLowerCase().includes(q)) ||
        (p.cwd && p.cwd.toLowerCase().includes(q)) ||
        (p.projectName && p.projectName.toLowerCase().includes(q)) || p.portRole.includes(q)
    );
  }

  // 3. Group system items that share the same PID into a single clean row with multiple port badges
  const rows = [];
  const sysPidMap = new Map();

  for (const item of list) {
    if (item.category === 'system' && !item.isConflict) {
      if (!sysPidMap.has(item.pid)) {
        const groupRow = {
          ...item,
          rowKey: `sys_${item.pid}`,
          ports: [item.port]
        };
        sysPidMap.set(item.pid, groupRow);
        rows.push(groupRow);
      } else {
        const existing = sysPidMap.get(item.pid);
        if (!existing.ports.includes(item.port)) {
          existing.ports.push(item.port);
        }
      }
    } else {
      rows.push({
        ...item,
        rowKey: `port_${item.port}`,
        ports: [item.port]
      });
    }
  }

  return rows;
});

function toggleExpand(rowKey) {
  const next = new Set(expandedKeys.value);
  if (next.has(rowKey)) {
    next.delete(rowKey);
  } else {
    next.add(rowKey);
  }
  expandedKeys.value = next;
}

function copyPortAddress(port) {
  const addr = `localhost:${port}`;
  navigator.clipboard.writeText(addr);
  emit('notify', { icon: '✓', msg: `已复制 ${addr}` });
}

async function handleKillPort(item) {
  if (killingPort.value) return;

  if (item.category === 'system' && !item.isConflict) {
    if (confirmKillKey.value !== item.rowKey) {
      confirmKillKey.value = item.rowKey;
      if (confirmKillTimer) clearTimeout(confirmKillTimer);
      confirmKillTimer = setTimeout(() => {
        confirmKillKey.value = '';
      }, 3000);
      emit('notify', {
        icon: '!',
        msg: `[${item.command}] 属于${item.serviceType || '系统或桌面进程'}，3 秒内再次点击以确认终止`
      });
      return;
    }
    if (confirmKillTimer) clearTimeout(confirmKillTimer);
    confirmKillKey.value = '';
  }

  killingPort.value = item.port;
  try {
    if (window.electronAPI?.killPortProcess) {
      const res = await window.electronAPI.killPortProcess({ pid: item.pid, port: item.port });
      if (res && res.success) {
        emit('notify', { icon: '✓', msg: res.message || `已释放端口 :${item.port}` });
        await loadPorts();
      } else {
        emit('notify', { icon: '!', msg: res?.message || `释放端口 :${item.port} 失败` });
      }
    }
  } catch (err) {
    emit('notify', { icon: '✕', msg: `释放端口失败: ${err.message}` });
  } finally {
    killingPort.value = null;
  }
}

async function handleKillAllConflicts() {
  const conflicts = portsList.value.filter((p) => p.isConflict);
  if (conflicts.length === 0 || killingPort.value) return;
  for (const item of conflicts) {
    killingPort.value = item.port;
    try {
      await window.electronAPI?.killPortProcess({ pid: item.pid, port: item.port });
    } catch {}
  }
  killingPort.value = null;
  emit('notify', { icon: '✓', msg: `已释放全部 ${conflicts.length} 个冲突端口` });
  await loadPorts();
}

function openUrl(url) {
  if (window.electronAPI?.openUrl) {
    window.electronAPI.openUrl(url);
  } else {
    window.open(url, '_blank');
  }
}

function openFinder(pathStr) {
  if (!pathStr || pathStr === '/') return;
  if (window.electronAPI?.showInFinder) {
    window.electronAPI.showInFinder(pathStr);
  }
}

function copyText(text, key) {
  if (!text) return;
  navigator.clipboard.writeText(text);
  copiedKey.value = key;
  emit('notify', { icon: '✓', msg: '已复制到剪贴板' });
  setTimeout(() => {
    if (copiedKey.value === key) {
      copiedKey.value = '';
    }
  }, 2000);
}

onUnmounted(() => {
  if (confirmKillTimer) clearTimeout(confirmKillTimer);
});

defineExpose({
  loadPorts
});
</script>
