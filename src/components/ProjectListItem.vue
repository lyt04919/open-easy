<template>
  <div
    ref="rowRef"
    class="project-row oil-row group relative flex items-center justify-between gap-4 px-4 py-3 cursor-pointer select-none"
    :class="[
      isFocused ? 'bg-emerald-50/70 dark:bg-emerald-950/25' : 'hover:bg-zinc-50/90 dark:hover:bg-zinc-800/45',
      isDragOver ? 'bg-emerald-50 dark:bg-emerald-950/35 outline outline-2 -outline-offset-2 outline-emerald-500/60' : ''
    ]"
    :data-focused="isFocused"
    draggable="true"
    @dragstart="onDragStart"
    @dragover="onDragOver"
    @dragleave="isDragOver = false"
    @drop="onDrop"
    @dragend="onDragEnd"
    @click="handleClick"
    @contextmenu.prevent="$emit('card-contextmenu', $event, project)"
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
            v-if="project.customIcon"
            :src="project.customIcon"
            alt=""
            class="w-full h-full pointer-events-none"
            :class="isNativeAppIcon ? (isAppProject ? 'object-contain scale-[1.18]' : 'object-cover rounded-xl') : 'object-cover'"
          />
          <span v-else-if="project.customEmoji" class="text-lg leading-none">
            {{ project.customEmoji }}
          </span>
          <TechIcon v-else :name="effectiveTech" :size="20" />
        </div>
        <span
          class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-zinc-900"
          :class="statusDotClass"
          :title="statusTooltip"
        ></span>
      </div>

      <!-- Title & Concise Subtitle -->
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <Pin v-if="project.pinned" :size="12" class="text-amber-500 shrink-0" title="已置顶" />

          <h3 class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {{ project.name }}
          </h3>

          <button
            v-if="project.hasCompose || project.composePath"
            @click.stop="$emit('toggle-mode', project)"
            class="oil-btn inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium shrink-0 cursor-pointer border"
            :class="(effectiveMode === 'local' || effectiveMode === 'hybrid')
              ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/20 hover:border-emerald-500/40'
              : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600'"
            :title="(effectiveMode === 'local' || effectiveMode === 'hybrid') ? '当前：开发模式（点击切换为成品模式）' : '当前：成品模式（点击切换为开发模式）'"
          >
            <span>{{ modeLabel }}</span>
            <ArrowLeftRight :size="10" class="opacity-65 shrink-0" />
          </button>
          <span
            v-else
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium shrink-0 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            title="当前：开发模式（仅本地热更新）"
          >
            {{ modeLabel }}
          </span>

          <button
            v-if="project.status === 'running' && project.frontendUrl && !project.waitingForReady && !project.configMissing"
            @click.stop="$emit('quick-open', project.frontendUrl)"
            class="oil-btn text-[11px] font-mono font-medium text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-0.5 shrink-0 cursor-pointer"
            :title="`打开 ${project.frontendUrl}`"
          >
            <span v-if="formatPortPair(project)">{{ formatPortPair(project) }}</span>
            <ArrowUpRight :size="11" />
          </button>
          <span
            v-else-if="formatPortPair(project) && !project.configMissing"
            class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0"
          >
            {{ formatPortPair(project) }}
          </span>

          <!-- Actionable Status Badges ONLY -->
          <span
            v-if="project.configMissing"
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0 flex items-center gap-1"
          >
            <AlertTriangle :size="11" />
            <span>路径失效</span>
          </span>
          <span
            v-else-if="project.status === 'running' && (project.healthStatus === 'unhealthy' || project.healthStatus === 'restarting')"
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0"
          >
            {{ project.healthStatus === 'restarting' ? '容器重启中' : '健康异常' }}
          </span>
          <button
            v-else-if="hasConflict"
            @click.stop="$emit('kill-conflict', project)"
            class="oil-btn px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-200 shrink-0 flex items-center gap-1 cursor-pointer"
            :title="conflictTooltip"
          >
            <AlertTriangle :size="11" />
            <span>端口冲突 · 释放</span>
          </button>
          <span
            v-else-if="project.sourceChanged && (effectiveMode === 'docker' || effectiveMode === 'docker-watch')"
            class="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 shrink-0"
            :title="project.sourceChangedReason || '源码自上次构建后已更新'"
          >
            代码已更新
          </span>
        </div>

        <p class="text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
          <span v-if="project.status === 'starting'" class="text-amber-700 dark:text-amber-300 font-medium">
            {{ startingStageText || '正在启动服务...' }}
          </span>
          <span v-else>{{ subtitleText }}</span>
        </p>
      </div>
    </div>

    <!-- Right: Hover Utilities + Clear Primary Controls -->
    <div class="flex items-center gap-1.5 shrink-0" @click.stop>
      <div class="hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 mr-1">
        <button
          @click="$emit('open-editor', project)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="在编辑器中打开"
        >
          <Code2 :size="14" />
        </button>
        <button
          @click="$emit('open-terminal', project)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="在终端中打开目录"
        >
          <Terminal :size="14" />
        </button>
        <button
          @click="$emit('open-logs', project)"
          class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
          title="查看实时日志"
        >
          <ScrollText :size="14" />
        </button>
      </div>

      <!-- Primary Status / Action Controls -->
      <button
        v-if="project.configMissing"
        @click="$emit('relocate-project', project)"
        class="oil-btn px-3 py-1.5 rounded-xl text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 cursor-pointer"
      >
        <FolderSearch :size="13" />
        <span>重新定位</span>
      </button>

      <button
        v-else-if="project.status === 'starting'"
        @click="$emit('stop-project', project)"
        class="px-3 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer"
      >
        <Loader2 :size="13" class="animate-spin" />
        <span>停止启动</span>
      </button>

      <template v-else-if="project.status === 'running'">
        <button
          v-if="project.frontendUrl && !project.waitingForReady"
          @click="$emit('quick-open', project.frontendUrl)"
          class="oil-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
          title="在浏览器中打开"
        >
          <Globe :size="13" />
          <span>打开</span>
        </button>

        <button
          v-if="project.hasBuild && (effectiveMode === 'docker' || effectiveMode === 'docker-watch')"
          @click="$emit('rebuild-start', project)"
          :class="project.sourceChanged
            ? 'bg-amber-500 hover:bg-amber-400 text-white'
            : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'"
          class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer"
          title="源码有更新时，重建最新镜像并启动"
        >
          <Hammer :size="12" />
          <span>重建</span>
        </button>

        <button
          @click="$emit('stop-project', project)"
          :disabled="isStopping"
          class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-100 hover:bg-rose-50 text-zinc-700 hover:text-rose-600 dark:bg-zinc-800 dark:hover:bg-rose-950/50 dark:text-zinc-200 dark:hover:text-rose-300 disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
          title="停止项目"
        >
          <Loader2 v-if="isStopping" :size="11" class="animate-spin" />
          <Square v-else :size="11" class="fill-current" />
          <span>{{ isStopping ? '停止中' : '停止' }}</span>
        </button>
      </template>

      <template v-else>
        <button
          v-if="project.hasBuild && project.sourceChanged && (effectiveMode === 'docker' || effectiveMode === 'docker-watch')"
          @click="$emit('rebuild-start', project)"
          class="oil-btn px-2.5 py-1.5 rounded-xl text-xs font-medium bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-200 flex items-center gap-1 cursor-pointer"
          title="构建最新源码并启动"
        >
          <Hammer :size="12" />
          <span>重建启动</span>
        </button>

        <button
          @click="$emit('quick-start', project)"
          class="oil-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
          :title="(effectiveMode === 'local' || effectiveMode === 'hybrid') ? '开发模式启动' : '成品模式启动'"
        >
          <Play :size="12" class="fill-current" />
          <span>{{ project.issue ? '查看问题' : isAppProject ? '打开' : '启动' }}</span>
        </button>
      </template>

      <button
        @click="$emit('card-contextmenu', $event, project)"
        class="oil-btn w-7 h-7 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/70 cursor-pointer"
        title="更多操作"
      >
        <MoreHorizontal :size="15" />
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import {
  Pin,
  ArrowUpRight,
  ArrowLeftRight,
  AlertTriangle,
  Code2,
  Terminal,
  ScrollText,
  FolderSearch,
  Loader2,
  Globe,
  Hammer,
  Square,
  Play,
  MoreHorizontal
} from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import { formatPortPair } from '../utils/portConfiguration.js';
import { getTechGradient } from '../utils/techPresets.js';

const props = defineProps({
  project: { type: Object, required: true },
  hasConflict: { type: Boolean, default: false },
  conflictsList: { type: Array, default: () => [] },
  isFocused: { type: Boolean, default: false },
  isStopping: { type: Boolean, default: false },
  startingStageText: { type: String, default: '' }
});

const rowRef = ref(null);
watch(
  () => props.isFocused,
  (val) => {
    if (val) {
      rowRef.value?.scrollIntoView({ block: 'nearest' });
    }
  }
);

const emit = defineEmits([
  'activate',
  'open-detail',
  'quick-open',
  'quick-start',
  'rebuild-start',
  'stop-project',
  'restart-project',
  'toggle-mode',
  'toggle-pin',
  'open-editor',
  'open-terminal',
  'open-logs',
  'card-contextmenu',
  'kill-conflict',
  'relocate-project',
  'drag-start',
  'drag-drop',
  'drag-end'
]);

const isDragOver = ref(false);

const effectiveTech = computed(() => props.project.customTech || props.project.tech || 'Docker');
const isAppProject = computed(() => props.project.projectType === 'app' || Boolean(props.project.appPath));
const isNativeAppIcon = computed(() => Boolean(props.project.customIcon) && !props.project.customBgGradient);
const displayGradient = computed(() => {
  if (props.project.customBgGradient) return props.project.customBgGradient;
  if (isNativeAppIcon.value) return 'transparent';
  return getTechGradient(effectiveTech.value);
});
const effectiveMode = computed(() => props.project.launchMode || (props.project.composePath ? 'docker' : 'local'));

const modeLabel = computed(() => {
  switch (effectiveMode.value) {
    case 'local':
      return '开发';
    case 'hybrid':
      return '开发 + 容器';
    default:
      return '成品';
  }
});

const statusDotClass = computed(() => {
  if (props.project.issue || props.project.configMissing) return 'bg-rose-500';
  if (props.project.status === 'starting') return 'bg-amber-400';
  if (props.project.status === 'running') {
    if (props.project.healthStatus === 'unhealthy' || props.project.healthStatus === 'restarting') {
      return 'bg-rose-500';
    }
    return props.project.waitingForReady ? 'bg-orange-500' : 'bg-emerald-500';
  }
  return 'bg-zinc-300 dark:bg-zinc-600';
});

const statusTooltip = computed(() => {
  if (props.project.configMissing) return '项目路径不存在';
  if (props.project.status === 'starting') return '正在启动中';
  if (props.project.status === 'running') return props.project.waitingForReady ? '等待服务就绪' : '运行中';
  return '已停止';
});

const subtitleText = computed(() => {
  if (props.project.issue) return props.project.issue;
  if ((effectiveMode.value === 'local' || effectiveMode.value === 'hybrid') && props.project.devCommand) {
    const branchPrefix = props.project.gitBranch ? `${props.project.gitBranch} · ` : '';
    return `${branchPrefix}${props.project.devCommand}`;
  }
  if (props.project.gitBranch && props.project.description) {
    return `${props.project.gitBranch} · ${props.project.description}`;
  }
  return props.project.description || props.project.projectDir || props.project.composePath || '';
});

const conflictTooltip = computed(() => {
  if (Array.isArray(props.conflictsList) && props.conflictsList.length > 0) {
    return props.conflictsList.map((c) => `:${c.port} 被 ${c.details || '外部进程'} 占用`).join('；') + '（点击释放）';
  }
  return '检测到端口被占用，点击释放';
});

function handleClick() {
  emit('activate', props.project);
}

function onDragStart(e) {
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', props.project.id);
  }
  emit('drag-start', props.project.id);
}

function onDragOver(e) {
  if (e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  isDragOver.value = true;
}

function onDrop(e) {
  isDragOver.value = false;
  if (e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  e.stopPropagation();
  emit('drag-drop', props.project.id);
}

function onDragEnd() {
  isDragOver.value = false;
  emit('drag-end');
}
</script>
