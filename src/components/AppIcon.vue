<template>
  <div
    class="flex flex-col items-center group cursor-pointer"
    :data-focused="isFocused"
    draggable="true"
    @dragstart="startDrag"
    @dragover.prevent
    @drop.prevent="$emit('drag-drop', project.id)"
    @dragend="endDrag"
    @click="handleClick"
    @contextmenu.prevent="$emit('card-contextmenu', $event, project)"
  >
    <!-- App Squircle Icon Container -->
    <div class="relative w-20 h-20 mb-2.5 rounded-[22px]" :class="{ 'ring-2 ring-emerald-600 ring-offset-4 ring-offset-transparent': isFocused }">
      <!-- Starting subtle halo ring -->
      <div
        v-if="project.status === 'starting'"
        class="absolute -inset-1 squircle motion-safe:animate-pulse ring-2 ring-amber-400/70 pointer-events-none"
      ></div>

      <!-- Main Squircle Icon -->
      <div
        class="w-full h-full squircle app-icon flex items-center justify-center relative oil-btn duration-200 group-hover:scale-[1.02]"
        :class="isNativeAppIcon ? '' : 'icon-gloss-light overflow-hidden'"
        :style="{ background: displayGradient }"
      >
        <!-- Icon Glass Specular Highlight -->
        <div
          v-if="!isNativeAppIcon"
          class="absolute inset-0 bg-gradient-to-tr from-transparent via-white/10 to-white/40 pointer-events-none"
        ></div>

        <!-- Pin Badge / Toggle Button (Top Left) -->
        <button
          @click.stop="$emit('toggle-pin', project)"
          :class="[
            project.pinned
              ? 'opacity-100 bg-amber-500/90 text-white border-amber-300 scale-100'
              : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 bg-black/40 text-white/90 border-white/30 hover:bg-amber-500/90 hover:border-amber-300',
            'absolute top-1.5 left-1.5 w-5 h-5 rounded-full flex items-center justify-center backdrop-blur-md shadow-xs border oil-btn z-20 cursor-pointer'
          ]"
          :title="project.pinned ? '取消置顶' : '置顶此项目到最前排'"
          :aria-label="project.pinned ? '取消置顶' : '置顶此项目'"
        >
          <Pin class="w-2.5 h-2.5" />
        </button>

        <!-- 1. Custom Image (Fills entire squircle directly without background) -->
        <img
          v-if="project.customIcon"
          :src="project.customIcon"
          alt="Project Icon"
          class="w-full h-full select-none pointer-events-none"
          :class="isNativeAppIcon ? (isAppProject ? 'object-contain scale-[1.18] drop-shadow-md' : 'object-cover squircle') : 'object-cover'"
        />

        <!-- 2. Custom Emoji -->
        <span
          v-else-if="project.customEmoji"
          class="text-3xl drop-shadow-md select-none"
        >
          {{ project.customEmoji }}
        </span>

        <!-- 3. Tech Stack SVG Logo (Custom or Default) -->
        <TechIcon
          v-else
          :name="effectiveTech"
          :size="36"
          class="drop-shadow-md"
        />

        <!-- Hover Quick Action Button (Direct Launch or Open Web) -->
        <button
          v-if="project.status === 'running' && project.frontendUrl && !project.waitingForReady"
          @click.stop="$emit('quick-open', project.frontendUrl)"
          class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer"
          title="在浏览器中直接打开前端页面"
          aria-label="在浏览器中打开"
        >
          <Globe class="w-3 h-3" />
        </button>
        <button
          v-else-if="!project.issue && project.status !== 'starting' && project.status !== 'running'"
          @click.stop="$emit('quick-start', project)"
          class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-zinc-900/80 hover:bg-emerald-600 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer pl-0.5"
          :title="isDevMode ? '开发模式启动' : '成品模式启动'"
          :aria-label="isDevMode ? '开发模式启动' : '成品模式启动'"
        >
          <Play class="w-3 h-3 fill-current" />
        </button>
      </div>

    </div>

    <!-- App Name Label -->
    <span :title="project.name" class="w-full break-words px-1 text-xs leading-4 font-semibold text-zinc-800 dark:text-zinc-200 text-center">
      {{ project.name }}
    </span>
    <!-- Subtitle (Mode Switcher + Tech) -->
    <div class="text-[11px] text-zinc-600 dark:text-zinc-400 font-mono mt-1 flex items-center justify-center gap-1 max-w-[126px]">
      <button
        v-if="project.hasCompose || project.composePath"
        @click.stop="$emit('toggle-mode', project)"
        class="oil-btn inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-sans text-[11px] leading-none font-medium shrink-0 cursor-pointer border"
        :class="isDevMode
          ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
          : 'bg-zinc-200/70 hover:bg-zinc-300/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 border-zinc-300/70 dark:border-zinc-700'"
        :title="isDevMode ? '当前：开发模式（点击切换为成品模式）' : '当前：成品模式（点击切换为开发模式）'"
      >
        <span>{{ isDevMode ? '开发' : '成品' }}</span>
        <ArrowLeftRight :size="10" class="opacity-70 shrink-0" />
      </button>
      <span
        v-else-if="!isAppProject"
        class="px-1.5 py-0.5 rounded-md font-sans text-[11px] leading-none font-medium shrink-0 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        title="当前：开发模式（仅本地热更新）"
      >
        开发
      </span>
      <button
        type="button"
        @click.stop="$emit('open-detail', project, 'run')"
        class="oil-btn min-h-6 px-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-sans font-semibold cursor-pointer focus-visible:outline-emerald-600"
      >
        详情
      </button>
    </div>
    <div class="mt-1 flex max-w-full flex-wrap items-center justify-center gap-x-1 text-[11px] text-zinc-600 dark:text-zinc-400">
      <AlertTriangle v-if="project.issue" :size="12" class="text-rose-600 dark:text-rose-400" />
      <span v-else-if="project.status === 'running' || project.status === 'starting'" class="size-1.5 rounded-full"
        :class="project.waitingForReady || project.status === 'starting' ? 'bg-amber-500' : 'bg-emerald-500'" />
      <span :class="{ 'text-rose-700 dark:text-rose-400': project.issue }">{{ project.issue || statusLabel }}</span>
      <span v-if="portPair && !isAppProject" class="font-mono whitespace-nowrap">{{ portPair }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Pin, AlertTriangle, Globe, Play, ArrowLeftRight } from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import { formatPortPair } from '../utils/portConfiguration.js';
import { getTechGradient } from '../utils/techPresets.js';

const props = defineProps({
  project: {
    type: Object,
    required: true
  },
  isFocused: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['drag-start', 'drag-drop', 'drag-end', 'activate', 'open-detail', 'quick-open', 'quick-start', 'toggle-mode', 'toggle-pin', 'card-contextmenu']);

let dragging = false;
function startDrag() {
  dragging = true;
  emit('drag-start', props.project.id);
}
function endDrag() {
  emit('drag-end');
  setTimeout(() => { dragging = false; }, 0);
}
function handleClick() {
  if (!dragging) emit('activate', props.project);
}

const effectiveTech = computed(() => {
  return props.project.customTech || props.project.tech || 'Docker';
});

const portPair = computed(() => formatPortPair(props.project));
const effectiveMode = computed(() => props.project.launchMode || (props.project.composePath ? 'docker' : 'local'));
const isDevMode = computed(() => effectiveMode.value === 'local' || effectiveMode.value === 'hybrid');

const isAppProject = computed(() => props.project.projectType === 'app' || Boolean(props.project.appPath));
const statusLabel = computed(() => {
  if (props.project.status === 'starting') return '启动中';
  if (props.project.waitingForReady) return '等待就绪';
  if (props.project.status === 'running') return '运行中';
  return isAppProject.value ? '打开应用' : '已停止';
});

const isNativeAppIcon = computed(() => Boolean(props.project.customIcon) && !props.project.customBgGradient);

const displayGradient = computed(() => {
  if (props.project.customBgGradient) {
    return props.project.customBgGradient;
  }
  if (isNativeAppIcon.value) {
    return 'transparent';
  }
  return getTechGradient(effectiveTech.value);
});
</script>
