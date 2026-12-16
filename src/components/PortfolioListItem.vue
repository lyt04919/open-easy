<template>
  <div
    class="project-row oil-row group relative flex items-center justify-between gap-4 px-4 py-3 cursor-pointer select-none hover:bg-zinc-50/90 dark:hover:bg-zinc-800/45"
    @click="$emit('open-detail', item)"
    @contextmenu.prevent="$emit('card-contextmenu', $event, item)"
  >
    <!-- Left: Icon + Status Dot + Info -->
    <div class="flex items-center gap-3 min-w-0 flex-1">
      <div class="relative shrink-0">
        <div
          class="w-9 h-9 flex items-center justify-center text-white"
          :class="isNativeAppIcon ? '' : 'rounded-xl icon-gloss-light overflow-hidden'"
          :style="{ background: displayGradient }"
        >
          <img
            v-if="item.customIcon"
            :src="item.customIcon"
            alt=""
            class="w-full h-full pointer-events-none"
            :class="isNativeAppIcon ? 'object-contain scale-[1.15]' : 'object-cover'"
          />
          <span v-else-if="item.customEmoji" class="text-lg leading-none">
            {{ item.customEmoji }}
          </span>
          <TechIcon v-else :name="effectiveTech" :size="20" />
        </div>
        <span
          class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-zinc-900"
          :class="statusDotClass"
        ></span>
      </div>

      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <Pin v-if="item.pinned" :size="12" class="text-amber-500 shrink-0" title="已置顶" />
          <h3 class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {{ item.name }}
          </h3>

          <span
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium shrink-0"
            :class="kindBadgeClass"
          >
            {{ kindLabel }}
          </span>

          <span
            v-if="item.linkedProjectId && !item.linkedMissing"
            class="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0"
            title="已关联启动台项目，运行状态实时同步"
          >
            启动台联动
          </span>

          <button
            v-if="kind === 'service' && item.status === 'running' && item.frontendUrl && !item.pathMissing"
            @click.stop="$emit('open-url', item.frontendUrl)"
            class="oil-btn text-[11px] font-mono font-medium text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-0.5 shrink-0 cursor-pointer"
          >
            <span v-if="formatPortPair(item)">{{ formatPortPair(item) }}</span>
            <ArrowUpRight :size="11" />
          </button>
          <span
            v-else-if="kind === 'service' && formatPortPair(item) && !item.pathMissing"
            class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0"
          >
            {{ formatPortPair(item) }}
          </span>
          <span
            v-else-if="kind === 'github' && item.repoMeta?.fullName"
            class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate"
          >
            {{ item.repoMeta.fullName }}
            <template v-if="item.repoMeta?.stars > 0"> · ★ {{ item.repoMeta.stars }}</template>
          </span>
          <span
            v-else-if="kind === 'app'"
            class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0"
          >
            {{ item.appPath ? 'macOS App' : (effectiveTech || 'Desktop') }}
          </span>

          <span
            v-if="item.pathMissing"
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0 flex items-center gap-1"
          >
            <AlertTriangle :size="11" />
            <span>路径失效</span>
          </span>
        </div>

        <p class="text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
          {{ subtitleText }}
        </p>
      </div>
    </div>

    <!-- Right: Hover Utilities + Primary Actions -->
    <div class="flex items-center gap-1.5 shrink-0" @click.stop>
      <div class="hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 mr-1">
        <button
          v-if="item.githubUrl"
          @click="$emit('open-url', item.githubUrl)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="打开 GitHub 仓库"
        >
          <GitBranch :size="14" />
        </button>
        <button
          v-if="item.projectDir"
          @click="$emit('open-editor', item.projectDir)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="在编辑器中打开"
        >
          <Code2 :size="14" />
        </button>
        <button
          v-if="item.projectDir"
          @click="$emit('open-terminal', item.projectDir)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="在终端中打开目录"
        >
          <Terminal :size="14" />
        </button>
        <button
          v-if="item.projectDir || item.appPath"
          @click="$emit('show-finder', item.projectDir || item.appPath)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="在访达中显示"
        >
          <Folder :size="14" />
        </button>
      </div>

      <!-- Primary CTA by Kind -->
      <template v-if="kind === 'service'">
        <button
          v-if="isStarting || item.status === 'starting'"
          disabled
          class="px-3 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5 cursor-not-allowed"
        >
          <Loader2 :size="13" class="animate-spin" />
          <span>启动中</span>
        </button>
        <template v-else-if="item.status === 'running'">
          <button
            v-if="item.frontendUrl"
            @click="$emit('open-url', item.frontendUrl)"
            class="oil-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Globe :size="13" />
            <span>打开</span>
          </button>
          <button
            @click="$emit('stop-item', item)"
            :disabled="isStopping"
            class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 dark:hover:text-rose-300 disabled:opacity-60 flex items-center gap-1 cursor-pointer"
          >
            <Loader2 v-if="isStopping" :size="11" class="animate-spin" />
            <Square v-else :size="11" class="fill-current" />
            <span>{{ isStopping ? '停止中' : '停止' }}</span>
          </button>
        </template>
        <button
          v-else
          @click="$emit('start-item', item)"
          class="oil-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
        >
          <Play :size="12" class="fill-current" />
          <span>启动</span>
        </button>
      </template>

      <template v-else-if="kind === 'app'">
        <button
          v-if="item.status === 'running'"
          @click="$emit('stop-item', item)"
          :disabled="isStopping"
          class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
        >
          <Square :size="11" class="fill-current" />
          <span>停止</span>
        </button>
        <button
          @click="$emit('launch-app', item)"
          class="oil-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 cursor-pointer"
        >
          <Play :size="12" class="fill-current" />
          <span>打开软件</span>
        </button>
      </template>

      <template v-else>
        <button
          v-if="item.githubUrl"
          @click="$emit('open-url', item.githubUrl)"
          class="oil-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 flex items-center gap-1.5 cursor-pointer"
        >
          <ExternalLink :size="12" />
          <span>打开 GitHub</span>
        </button>
      </template>

      <button
        @click="$emit('card-contextmenu', $event, item)"
        class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
        title="更多操作"
      >
        <MoreHorizontal :size="15" />
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import {
  Pin,
  ArrowUpRight,
  AlertTriangle,
  GitBranch,
  Code2,
  Terminal,
  Folder,
  Loader2,
  Globe,
  Square,
  Play,
  ExternalLink,
  MoreHorizontal
} from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import { formatPortPair } from '../utils/portConfiguration.js';
import { getTechGradient } from '../utils/techPresets.js';

const props = defineProps({
  item: { type: Object, required: true },
  isStarting: { type: Boolean, default: false },
  isStopping: { type: Boolean, default: false }
});

defineEmits([
  'open-detail',
  'start-item',
  'stop-item',
  'launch-app',
  'open-url',
  'open-editor',
  'open-terminal',
  'show-finder',
  'card-contextmenu'
]);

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
  if (kind.value === 'app') {
    return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
  }
  if (kind.value === 'github') {
    return 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300';
  }
  return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
});

const statusDotClass = computed(() => {
  if (props.item.pathMissing) return 'bg-rose-500';
  if (props.isStarting || props.item.status === 'starting') return 'bg-amber-400';
  if (props.item.status === 'running') return props.item.waitingForReady ? 'bg-orange-500' : 'bg-emerald-500';
  return 'bg-zinc-300 dark:bg-zinc-600';
});

const subtitleText = computed(() => {
  if (props.item.waitingForReady) return '运行中，等待服务就绪';
  if (props.item.description) return props.item.description;
  if (kind.value === 'github') return props.item.githubUrl || 'GitHub 仓库';
  if (kind.value === 'app') return props.item.appPath || props.item.projectDir || props.item.launchCommand || '桌面软件';
  return props.item.devCommand || props.item.projectDir || props.item.composePath || '';
});
</script>
