<template>
  <div>
    <!-- Inline Filter Bar + Sync Launcher + Compact View Switcher -->
    <div class="flex items-center justify-between gap-3 mb-3 flex-wrap">
      <!-- Filter Pills -->
      <div class="flex items-center gap-1.5 flex-wrap">
        <div
          ref="filterBarRef"
          class="relative inline-flex items-center p-1 rounded-xl bg-zinc-200/60 dark:bg-zinc-800/80 text-xs"
        >
          <span
            v-if="filterPillStyle.ready"
            aria-hidden="true"
            class="oil-sliding-pill absolute top-1 bottom-1 left-0 rounded-lg bg-white dark:bg-zinc-700 shadow-xs pointer-events-none"
            :style="{
              width: `${filterPillStyle.width}px`,
              transform: `translateX(${filterPillStyle.left}px)`
            }"
          ></span>

          <button
            v-for="tab in baseFilterTabs"
            :key="tab.id"
            :ref="el => setFilterBtnRef(tab.id, el)"
            @click="activeFilter = tab.id"
            :class="activeFilter === tab.id ? 'text-zinc-900 dark:text-zinc-100 font-semibold' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'"
            class="oil-btn relative z-10 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>{{ tab.label }}</span>
            <span class="text-[11px] opacity-75 font-mono">{{ tab.count }}</span>
          </button>
        </div>

        <!-- Custom Tag Filter Chips -->
        <button
          v-for="tag in allUniqueTags"
          :key="tag"
          @click="activeFilter = activeFilter === `tag:${tag}` ? 'all' : `tag:${tag}`"
          :class="activeFilter === `tag:${tag}`
            ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 font-semibold'
            : 'bg-white/70 hover:bg-white dark:bg-zinc-800/70 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/70 dark:border-zinc-700/70'"
          class="oil-btn px-2.5 py-1 rounded-xl text-[11px] cursor-pointer"
        >
          #{{ tag }}
        </button>
      </div>

      <!-- Right: Sync Launcher + Count + View Mode Switcher -->
      <div class="flex items-center gap-2 shrink-0">
        <button
          v-if="launcherProjects.length > 0"
          @click="$emit('sync-launcher')"
          class="oil-btn px-2.5 py-1 rounded-xl text-[11px] font-medium bg-white/80 hover:bg-white dark:bg-zinc-800/80 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center gap-1.5 cursor-pointer"
          title="将启动台中所有项目一键同步并关联到全部项目"
        >
          <RefreshCw :size="11" class="text-emerald-600 dark:text-emerald-400" />
          <span>同步启动台</span>
          <span
            v-if="unsyncedLauncherCount > 0"
            class="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold"
          >
            +{{ unsyncedLauncherCount }}
          </span>
        </button>

        <span class="text-[11px] text-zinc-600 dark:text-zinc-400">
          共 {{ displayedItems.length }} 个项目
        </span>

        <div class="relative inline-grid grid-cols-2 p-0.5 rounded-xl bg-zinc-200/60 dark:bg-zinc-800/80 text-xs">
          <span
            aria-hidden="true"
            class="oil-sliding-pill absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/2)] rounded-lg bg-white dark:bg-zinc-700 shadow-xs pointer-events-none"
            :style="{ transform: `translateX(${viewMode === 'launchpad' ? 100 : 0}%)` }"
          ></span>
          <button
            @click="$emit('update:viewMode', 'list')"
            :class="viewMode === 'list' ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'"
            class="oil-btn relative z-10 px-2 py-1 rounded-lg flex items-center justify-center cursor-pointer"
            title="列表视图"
          >
            <List :size="13" />
          </button>
          <button
            @click="$emit('update:viewMode', 'launchpad')"
            :class="viewMode === 'launchpad' ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'"
            class="oil-btn relative z-10 px-2 py-1 rounded-lg flex items-center justify-center cursor-pointer"
            title="图标网格视图"
          >
            <LayoutGrid :size="13" />
          </button>
        </div>
      </div>
    </div>

    <!-- Empty State 1: No Portfolio Items Yet -->
    <div
      v-if="items.length === 0"
      class="launcher-surface rounded-2xl p-9 flex flex-col items-center justify-center text-center my-6"
    >
      <div class="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mb-3">
        <Layers :size="22" class="text-emerald-600 dark:text-emerald-400" />
      </div>
      <h2 class="text-sm font-bold text-zinc-900 dark:text-zinc-100 mb-1">把你的全部项目收录到这里</h2>
      <p class="text-xs text-zinc-600 dark:text-zinc-400 mb-5 max-w-lg leading-relaxed">
        这里与「启动台」相互独立：既可以一键同步可启动服务，也可以收录本地开发的桌面软件、macOS <code class="font-mono">.app</code> 应用，以及纯 GitHub 仓库。
      </p>
      <div class="flex items-center justify-center gap-2.5 flex-wrap">
        <button
          v-if="launcherProjects.length > 0"
          @click="$emit('sync-launcher')"
          class="oil-btn px-4 py-2 rounded-xl bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw :size="13" />
          <span>一键同步启动台 ({{ launcherProjects.length }})</span>
        </button>
        <button
          @click="$emit('open-add', 'scan')"
          class="oil-btn px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <FolderSearch :size="13" />
          <span>批量扫描本地目录</span>
        </button>
        <button
          @click="$emit('open-add', 'app')"
          class="oil-btn px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <AppWindow :size="13" />
          <span>添加桌面软件 (.app)</span>
        </button>
        <button
          @click="$emit('open-add', 'github')"
          class="oil-btn px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <GitBranch :size="13" />
          <span>添加 GitHub 仓库</span>
        </button>
      </div>
    </div>

    <!-- Empty State 2: Filter No Match -->
    <div
      v-else-if="displayedItems.length === 0"
      class="launcher-surface rounded-2xl py-12 flex flex-col items-center justify-center text-center gap-2"
    >
      <Search :size="24" class="text-zinc-400" />
      <p class="text-xs font-medium text-zinc-700 dark:text-zinc-300">未找到匹配的项目</p>
      <button
        @click="resetFilters"
        class="oil-btn text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
      >
        清空搜索与筛选
      </button>
    </div>

    <!-- List View -->
    <div
      v-else-if="viewMode === 'list'"
      class="launcher-surface rounded-2xl overflow-hidden divide-y divide-zinc-200/70 dark:divide-zinc-800/80"
    >
      <PortfolioListItem
        v-for="item in displayedItems"
        :key="item.id"
        :item="item"
        :is-starting="startingIds.has(item.id)"
        :is-stopping="stoppingIds.has(item.id)"
        @open-detail="i => $emit('open-detail', i)"
        @start-item="i => $emit('start-item', i)"
        @stop-item="i => $emit('stop-item', i)"
        @launch-app="i => $emit('launch-app', i)"
        @open-url="u => $emit('open-url', u, item)"
        @open-editor="dir => $emit('open-editor', dir)"
        @open-terminal="dir => $emit('open-terminal', dir)"
        @show-finder="p => $emit('show-finder', p)"
        @card-contextmenu="(e, i) => $emit('card-contextmenu', e, i)"
      />
    </div>

    <!-- Launchpad Grid View -->
    <div
      v-else
      class="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-y-7 gap-x-4 px-2 py-4"
    >
      <PortfolioIconCard
        v-for="item in displayedItems"
        :key="item.id"
        :item="item"
        @open-detail="i => $emit('open-detail', i)"
        @start-item="i => $emit('start-item', i)"
        @stop-item="i => $emit('stop-item', i)"
        @launch-app="i => $emit('launch-app', i)"
        @open-url="u => $emit('open-url', u, item)"
        @toggle-pin="i => $emit('toggle-pin', i)"
        @card-contextmenu="(e, i) => $emit('card-contextmenu', e, i)"
      />
    </div>
  </div>
</template>

<script setup>
import { searchProjects } from '../utils/launcher.js';
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  RefreshCw,
  List,
  LayoutGrid,
  Layers,
  FolderSearch,
  AppWindow,
  GitBranch,
  Search
} from 'lucide-vue-next';
import PortfolioIconCard from './PortfolioIconCard.vue';
import PortfolioListItem from './PortfolioListItem.vue';

const props = defineProps({
  items: { type: Array, default: () => [] },
  launcherProjects: { type: Array, default: () => [] },
  searchQuery: { type: String, default: '' },
  viewMode: { type: String, default: 'launchpad' },
  startingIds: { type: Object, default: () => new Set() },
  stoppingIds: { type: Object, default: () => new Set() }
});

const emit = defineEmits([
  'open-add',
  'sync-launcher',
  'open-detail',
  'start-item',
  'stop-item',
  'launch-app',
  'open-url',
  'open-editor',
  'open-terminal',
  'show-finder',
  'toggle-pin',
  'card-contextmenu',
  'update:viewMode',
  'clear-search'
]);

const activeFilter = ref('all');
const filterBarRef = ref(null);
const filterBtnRefs = new Map();
const filterPillStyle = ref({ left: 0, width: 0, ready: false });

function setFilterBtnRef(id, el) {
  if (el) filterBtnRefs.set(id, el);
  else filterBtnRefs.delete(id);
}

function updateFilterPillPosition() {
  nextTick(() => {
    const activeBtn = filterBtnRefs.get(activeFilter.value);
    if (!activeBtn || !filterBarRef.value) {
      filterPillStyle.value = { ...filterPillStyle.value, ready: false };
      return;
    }
    filterPillStyle.value = {
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true
    };
  });
}

const serviceCount = computed(() => props.items.filter((i) => (i.kind || 'service') === 'service').length);
const appCount = computed(() => props.items.filter((i) => i.kind === 'app').length);
const githubCount = computed(() => props.items.filter((i) => i.kind === 'github').length);
const pinnedCount = computed(() => props.items.filter((i) => i.pinned).length);

const baseFilterTabs = computed(() => {
  const list = [
    { id: 'all', label: '全部', count: props.items.length },
    { id: 'service', label: '可启动', count: serviceCount.value },
    { id: 'app', label: '软件', count: appCount.value },
    { id: 'github', label: 'GitHub', count: githubCount.value }
  ];
  if (pinnedCount.value > 0) {
    list.push({ id: 'pinned', label: '置顶', count: pinnedCount.value });
  }
  return list;
});

const allUniqueTags = computed(() => {
  const set = new Set();
  props.items.forEach((p) => {
    if (Array.isArray(p.tags)) {
      p.tags.forEach((t) => {
        if (t && typeof t === 'string' && t.trim()) set.add(t.trim());
      });
    }
  });
  return Array.from(set);
});

const unsyncedLauncherCount = computed(() => {
  if (!props.launcherProjects.length) return 0;
  return props.launcherProjects.filter((lp) => {
    return !props.items.some((it) => {
      if (it.linkedProjectId && it.linkedProjectId === lp.id) return true;
      if ((it.kind || 'service') !== 'service') return false;
      if (lp.composePath && it.composePath && lp.composePath === it.composePath) return true;
      if (lp.projectDir && it.projectDir && lp.projectDir === it.projectDir) return true;
      return false;
    });
  }).length;
});

const displayedItems = computed(() => {
  const q = props.searchQuery.trim().toLowerCase();
  let list = props.items;

  if (activeFilter.value === 'service') {
    list = list.filter((p) => (p.kind || 'service') === 'service');
  } else if (activeFilter.value === 'app') {
    list = list.filter((p) => p.kind === 'app');
  } else if (activeFilter.value === 'github') {
    list = list.filter((p) => p.kind === 'github');
  } else if (activeFilter.value === 'pinned') {
    list = list.filter((p) => p.pinned);
  } else if (activeFilter.value.startsWith('tag:')) {
    const targetTag = activeFilter.value.slice(4);
    list = list.filter((p) => Array.isArray(p.tags) && p.tags.includes(targetTag));
  }

  if (q) return searchProjects(list, q);
  return [...list].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
});

defineExpose({ firstResult: computed(() => displayedItems.value[0]) });

function resetFilters() {
  activeFilter.value = 'all';
  emit('clear-search');
}

watch(
  [activeFilter, () => props.items.length, serviceCount, appCount, githubCount, pinnedCount, () => props.viewMode],
  () => updateFilterPillPosition()
);

watch([pinnedCount, allUniqueTags], () => {
  if (activeFilter.value === 'pinned' && pinnedCount.value === 0) {
    activeFilter.value = 'all';
  } else if (activeFilter.value.startsWith('tag:')) {
    const t = activeFilter.value.slice(4);
    if (!allUniqueTags.value.includes(t)) activeFilter.value = 'all';
  }
});

onMounted(() => {
  updateFilterPillPosition();
  window.addEventListener('resize', updateFilterPillPosition);
});

onUnmounted(() => {
  window.removeEventListener('resize', updateFilterPillPosition);
});
</script>
