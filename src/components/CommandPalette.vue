<template>
  <div
    class="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-start justify-center pt-[14vh] p-4 select-none window-no-drag"
    @click.self="$emit('close')"
  >
    <div class="oil-cmd-card w-full max-w-lg bg-white/95 dark:bg-[#18181b]/95 backdrop-blur-2xl rounded-2xl shadow-[0_25px_80px_rgba(0,0,0,0.4)] border border-zinc-200/80 dark:border-zinc-700/80 overflow-hidden text-zinc-800 dark:text-zinc-100">
      <!-- Search Input Header -->
      <div class="flex items-center px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800 space-x-2.5">
        <Search class="w-4 h-4 text-zinc-500 shrink-0" />
        <input
          ref="inputRef"
          v-model="query"
          @keydown.stop="onInputKeyDown"
          type="text"
          placeholder="搜索项目、拼音首字母、端口或操作…"
          class="flex-1 bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-500 focus:outline-none"
        />
        <kbd class="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
          ESC
        </kbd>
      </div>

      <!-- Command Items List -->
      <div ref="listRef" class="max-h-[min(42vh,340px)] overflow-y-auto p-1.5 space-y-0.5">
        <div v-if="filteredItems.length === 0" class="py-10 text-center text-xs text-zinc-400">
          未找到匹配的快捷指令或工程
        </div>

        <button
          v-for="(item, idx) in filteredItems"
          :key="item.id"
          :ref="el => setItemRef(el, idx)"
          @click="executeItem(item)"
          @mousemove="selectedIndex = idx"
          :class="selectedIndex === idx
            ? 'bg-emerald-600 text-white shadow-xs'
            : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'"
          class="w-full px-3 py-2 rounded-xl flex items-center justify-between text-xs transition-colors cursor-pointer text-left"
        >
          <div class="flex items-center space-x-2.5 min-w-0 pr-3">
            <img v-if="item.action.project?.customIcon" :src="item.action.project.customIcon" class="size-6 rounded-md object-cover" alt="" />
            <component v-else
              :is="item.icon"
              class="w-3.5 h-3.5 shrink-0"
              :class="selectedIndex === idx ? 'text-white' : (item.iconColor || 'text-zinc-500 dark:text-zinc-400')"
            />
            <div class="min-w-0">
              <div class="font-medium truncate">{{ item.title }}</div>
              <div
                v-if="item.subtitle"
                class="text-[11px] truncate"
                :class="selectedIndex === idx ? 'text-white/85' : 'text-zinc-600 dark:text-zinc-400'"
              >
                {{ item.subtitle }}
              </div>
            </div>
          </div>

          <span
            class="text-[11px] font-mono px-1.5 py-0.5 rounded shrink-0"
            :class="selectedIndex === idx ? 'bg-white/20 text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'"
          >
            {{ item.badge }}
          </span>
        </button>
      </div>

      <div v-if="chosen" class="px-4 py-2 border-t dark:border-zinc-700 flex flex-wrap gap-3 text-xs">
        <button v-for="a in related" :key="a.type" class="cursor-pointer hover:text-emerald-600" @click="executeItem({action:a})">{{ a.label }}</button>
      </div>
      <div class="px-3.5 py-2 border-t border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/40 flex items-center justify-between text-[11px] text-zinc-600 dark:text-zinc-400">
        <div class="flex items-center space-x-3">
          <span>↑↓ 选择</span>
          <span>↵ 执行</span>
          <span>Esc 关闭</span>
        </div>
        <span class="font-mono">空格 详情</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { searchProjects, defaultAction, actionNames, lastUse } from '../utils/launcher.js';
import { ref, computed, onMounted, nextTick, watch } from 'vue';
import {
  Search,
  Play,
  Globe,
  Moon,
  Trash2,
  RefreshCw,
  Network,
  Settings,
  SunMoon,
  Layers,
  AppWindow,
  GitBranch
} from 'lucide-vue-next';

const props = defineProps({
  projects: { type: Array, default: () => [] }
});

const emit = defineEmits(['close', 'execute']);

const query = ref('');
const selectedIndex = ref(0);
const inputRef = ref(null);
const itemRefs = new Map();

function setItemRef(el, idx) {
  if (el) itemRefs.set(idx, el);
  else itemRefs.delete(idx);
}

const allCommands = computed(() => {
  const items = [];

  items.push(
    {
      id: 'global-portfolio',
      title: '切换到「全部项目」工作区',
      subtitle: '集中查看可启动服务、桌面软件与 GitHub 仓库',
      keywords: 'portfolio all projects apps github switch',
      badge: 'View',
      icon: Layers,
      action: { type: 'switch-portfolio' }
    },
    {
      id: 'global-launcher',
      title: '切换到「启动台」',
      subtitle: '回到快速一键启停与容器管理视图',
      keywords: 'launcher home switch',
      badge: 'View',
      icon: RefreshCw,
      action: { type: 'switch-launcher' }
    },
    {
      id: 'global-sync-portfolio',
      title: '一键同步启动台项目到「全部项目」',
      subtitle: '自动关联可启动项目并在全部项目中统一展示',
      keywords: 'sync launcher portfolio projects',
      badge: 'Sync',
      icon: RefreshCw,
      action: { type: 'sync-launcher-portfolio' }
    },
    {
      id: 'global-sleep-all',
      title: '全部停止 · 所有运行中项目',
      subtitle: '停止全部运行中的本地服务与容器',
      keywords: 'sleep all stop containers memory',
      badge: 'Global',
      icon: Moon,
      action: { type: 'sleep-all' }
    },
    {
      id: 'global-prune',
      title: '可视化清理 Docker 磁盘空间',
      subtitle: '分析镜像、容器、构建缓存与数据卷占用',
      keywords: 'prune clean cache disk df docker',
      badge: 'Global',
      icon: Trash2,
      action: { type: 'open-prune' }
    },
    {
      id: 'global-sync',
      title: '从 OrbStack 发现并同步项目',
      subtitle: '读取已部署 Compose 项目或本地导入',
      keywords: 'sync orbstack import add project',
      badge: 'Global',
      icon: RefreshCw,
      action: { type: 'open-sync' }
    },
    {
      id: 'global-ports',
      title: '打开本机端口监控面板',
      subtitle: '查看 LISTEN 端口归属并处理冲突',
      keywords: 'ports kill conflict lsof network',
      badge: 'View',
      icon: Network,
      action: { type: 'open-ports' }
    },
    {
      id: 'global-theme',
      title: '切换明亮 / 深色主题',
      subtitle: '立即切换空间外观模式',
      keywords: 'theme dark light mode appearance',
      badge: 'Theme',
      icon: SunMoon,
      action: { type: 'toggle-theme' }
    },
    {
      id: 'global-settings',
      title: '打开工作台偏好设置',
      subtitle: '配置快捷键、开机自启与默认开发工具',
      keywords: 'settings preferences config shortcut',
      badge: 'Prefs',
      icon: Settings,
      action: { type: 'open-settings' }
    }
  );

  return items;
});

const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  const projects = q ? searchProjects(props.projects, q) :
    [...props.projects].sort((a,b) => lastUse(b) - lastUse(a) || Number(!!b.pinned) - Number(!!a.pinned));
  const rows = projects.map(p => ({
    id: 'project:' + p.key, title: p.name, subtitle: p.issue || p.frontendUrl || p.projectDir || p.githubUrl,
    icon: p.kind === 'github' ? GitBranch : p.kind === 'app' || p.appPath ? AppWindow : p.status === 'running' ? Globe : Play,
    badge: actionNames[defaultAction(p)], action: { type: 'activate', project: p }
  }));
  const commands = allCommands.value.filter(c => q.split(/\s+/).every(t => (c.title + ' ' + c.keywords).toLowerCase().includes(t)));
  if (q) return [...rows, ...commands];
  const priority = rows.filter(r => lastUse(r.action.project) || r.action.project.pinned);
  const count = Math.max(4, priority.length);
  return [...rows.slice(0, count), ...commands, ...rows.slice(count)];
});

const chosen = computed(() => filteredItems.value[selectedIndex.value]?.action.project);
const related = computed(() => {
  const project = chosen.value;
  if (!project) return [];
  const actions = [{ type: 'details', label: '详情' }];
  if (project.projectDir || project.composePath) {
    actions.push({ type: 'open-editor', label: '编辑器 ⌘E' }, { type: 'open-terminal', label: '终端 ⌘T' });
    if (!project.appPath) actions.push({ type: 'open-logs', label: '日志 ⌘L' });
  }
  if (project.status === 'running' || project.status === 'starting') {
    actions.push({ type: 'stop-project', label: '停止' });
    if (!project.portfolio && project.status === 'running') actions.push({ type: 'restart-project', label: '重启' });
  }
  if (!project.portfolio && project.hasBuild && project.composePath) actions.push({ type: 'rebuild-start', label: '重建' });
  return actions.map(a => ({ ...a, project }));
});

watch(filteredItems, (list, before) => {
  const id = before?.[selectedIndex.value]?.id;
  selectedIndex.value = Math.max(0, list.findIndex(i => i.id === id));
});
watch(query, () => { selectedIndex.value = 0; nextTick(() => itemRefs.get(0)?.scrollIntoView({ block: 'nearest' })); });

function executeItem(item) {
  if (!item) return;
  emit('execute', item.action);
  emit('close');
}

function onInputKeyDown(e) {
  if (e.isComposing) return;
  const type = e.key === ' ' ? 'details' : (e.metaKey || e.ctrlKey) &&
    ({ e: 'open-editor', t: 'open-terminal', l: 'open-logs' })[e.key.toLowerCase()];
  const action = related.value.find(a => a.type === type);
  if (action) {
    e.preventDefault();
    executeItem({ action });
    return;
  }
  const total = filteredItems.value.length;
  if (e.key === 'Escape') {
    e.preventDefault();
    emit('close');
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (total > 0) {
      selectedIndex.value = (selectedIndex.value + 1) % total;
      nextTick(() => itemRefs.get(selectedIndex.value)?.scrollIntoView({ block: 'nearest' }));
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (total > 0) {
      selectedIndex.value = (selectedIndex.value - 1 + total) % total;
      nextTick(() => itemRefs.get(selectedIndex.value)?.scrollIntoView({ block: 'nearest' }));
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (total > 0) {
      executeItem(filteredItems.value[selectedIndex.value]);
    }
  }
}

onMounted(() => {
  nextTick(() => {
    inputRef.value?.focus();
  });
});
</script>
