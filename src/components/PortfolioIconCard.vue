<template>
  <div
    class="flex flex-col items-center group cursor-pointer"
    @click="$emit('open-detail', item)"
    @contextmenu.prevent="$emit('card-contextmenu', $event, item)"
  >
    <!-- App Squircle Icon Container -->
    <div class="relative w-20 h-20 mb-2.5">
      <!-- Starting subtle halo ring -->
      <div
        v-if="item.status === 'starting'"
        class="absolute -inset-1 squircle ring-2 ring-amber-400/70 pointer-events-none"
      ></div>

      <!-- Main Squircle Icon -->
      <div
        class="w-full h-full app-icon flex items-center justify-center relative oil-btn duration-200 group-hover:scale-[1.02]"
        :class="isNativeAppIcon ? '' : 'squircle icon-gloss-light overflow-hidden'"
        :style="{ background: displayGradient }"
      >
        <!-- Icon Glass Specular Highlight -->
        <div
          v-if="!isNativeAppIcon"
          class="absolute inset-0 bg-gradient-to-tr from-transparent via-white/10 to-white/40 pointer-events-none"
        ></div>

        <!-- Pin Badge / Toggle Button (Top Left) -->
        <button
          @click.stop="$emit('toggle-pin', item)"
          :class="[
            item.pinned
              ? 'opacity-100 bg-amber-500/90 text-white border-amber-300 scale-100'
              : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 bg-black/40 text-white/90 border-white/30 hover:bg-amber-500/90 hover:border-amber-300',
            'absolute top-1.5 left-1.5 w-5 h-5 rounded-full flex items-center justify-center backdrop-blur-md shadow-xs border oil-btn z-20 cursor-pointer'
          ]"
          :title="item.pinned ? '取消置顶' : '置顶此项目到最前排'"
          :aria-label="item.pinned ? '取消置顶' : '置顶此项目'"
        >
          <Pin class="w-2.5 h-2.5" />
        </button>

        <!-- Top Right Contextual Badge -->
        <div
          v-if="item.pathMissing"
          class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-bold bg-rose-600 text-white shadow-xs tracking-tight flex items-center space-x-0.5 border border-rose-300 z-10"
          title="本地路径不存在，请在详情中重新定位"
        >
          <AlertTriangle class="w-2.5 h-2.5" />
          <span>丢失</span>
        </div>
        <div
          v-else-if="kind === 'service' && item.frontendPort"
          class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-mono font-medium bg-black/30 backdrop-blur-md text-white border border-white/30 shadow-xs tracking-tight z-10"
        >
          :{{ item.frontendPort }}
        </div>
        <div
          v-else-if="kind === 'app'"
          class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[10px] leading-none font-medium bg-black/30 backdrop-blur-md text-white border border-white/30 shadow-xs tracking-tight z-10"
        >
          App
        </div>
        <div
          v-else-if="kind === 'github' && starsLabel"
          class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full text-[10px] leading-none font-mono font-medium bg-black/35 backdrop-blur-md text-amber-200 border border-white/25 shadow-xs tracking-tight z-10"
          :title="`${item.repoMeta?.stars || 0} Stars`"
        >
          ★ {{ starsLabel }}
        </div>

        <!-- 1. Custom Image (including extracted macOS .app icon) -->
        <img
          v-if="item.customIcon"
          :src="item.customIcon"
          alt="Project Icon"
          class="w-full h-full select-none pointer-events-none"
          :class="isNativeAppIcon ? 'object-contain scale-[1.18] drop-shadow-md' : 'object-cover'"
        />

        <!-- 2. Custom Emoji -->
        <span
          v-else-if="item.customEmoji"
          class="text-3xl drop-shadow-md select-none"
        >
          {{ item.customEmoji }}
        </span>

        <!-- 3. Tech Stack SVG Logo -->
        <TechIcon
          v-else
          :name="effectiveTech"
          :size="36"
          class="drop-shadow-md"
        />

        <!-- Hover Quick Action Button -->
        <template v-if="kind === 'service'">
          <button
            v-if="item.status === 'running' && item.frontendUrl"
            @click.stop="$emit('open-url', item.frontendUrl)"
            class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer"
            title="在浏览器中直接打开页面"
            aria-label="在浏览器中打开"
          >
            <Globe class="w-3 h-3" />
          </button>
          <button
            v-else-if="item.status !== 'starting' && item.status !== 'running'"
            @click.stop="$emit('start-item', item)"
            class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-zinc-900/80 hover:bg-emerald-600 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer pl-0.5"
            title="一键启动项目"
            aria-label="一键启动项目"
          >
            <Play class="w-3 h-3 fill-current" />
          </button>
        </template>

        <button
          v-else-if="kind === 'app'"
          @click.stop="$emit('launch-app', item)"
          class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer pl-0.5"
          title="一键打开软件"
          aria-label="一键打开软件"
        >
          <Play class="w-3 h-3 fill-current" />
        </button>

        <button
          v-else-if="kind === 'github' && item.githubUrl"
          @click.stop="$emit('open-url', item.githubUrl)"
          class="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-zinc-900/85 hover:bg-emerald-600 text-white shadow-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 oil-btn hover:scale-110 z-20 cursor-pointer"
          title="在浏览器打开 GitHub 仓库"
          aria-label="打开 GitHub 仓库"
        >
          <ExternalLink class="w-3 h-3" />
        </button>
      </div>

      <!-- Dock LED indicator -->
      <div class="h-3 flex items-center justify-center mt-1">
        <span
          v-if="item.status === 'running'"
          class="w-1.5 h-1.5 rounded-full"
          :class="item.waitingForReady ? 'bg-orange-500' : 'bg-emerald-500 led-green-light'"
          :title="item.waitingForReady ? '运行中，等待服务就绪' : '运行中'"
        ></span>
        <span
          v-else-if="item.status === 'starting'"
          class="w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.75)]"
          title="启动中"
        ></span>
      </div>
    </div>

    <!-- App Name Label -->
    <span class="text-xs font-semibold text-zinc-800 dark:text-zinc-200 tracking-tight text-center max-w-[100px] truncate group-hover:text-zinc-950 dark:group-hover:text-white transition-colors">
      {{ item.name }}
    </span>

    <!-- Subtitle (Kind Pill + Tech) -->
    <div class="text-[11px] text-zinc-600 dark:text-zinc-400 font-mono mt-1 flex items-center justify-center gap-1 max-w-[126px]">
      <span
        class="px-1.5 py-0.5 rounded-md font-sans text-[10px] leading-none font-medium shrink-0"
        :class="kindPillClass"
      >
        {{ kindLabel }}
      </span>
      <span class="truncate text-[11px] opacity-85">{{ subLabel }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Pin, AlertTriangle, Globe, Play, ExternalLink } from 'lucide-vue-next';
import TechIcon from './TechIcon.vue';
import { getTechGradient } from '../utils/techPresets.js';

const props = defineProps({
  item: {
    type: Object,
    required: true
  }
});

defineEmits([
  'open-detail',
  'start-item',
  'stop-item',
  'launch-app',
  'open-url',
  'toggle-pin',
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

const subLabel = computed(() => {
  if (props.item.customTech) return props.item.customTech;
  if (kind.value === 'github') {
    return props.item.repoMeta?.language || (props.item.tech && props.item.tech !== 'GitHub' ? props.item.tech : 'Repo');
  }
  if (kind.value === 'app') {
    return props.item.tech && props.item.tech !== 'macOS App' ? props.item.tech : 'macOS';
  }
  return props.item.tech || 'Service';
});

const kindLabel = computed(() => {
  if (kind.value === 'app') return '软件';
  if (kind.value === 'github') return 'GitHub';
  return '可启动';
});

const kindPillClass = computed(() => {
  if (kind.value === 'app') {
    return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
  }
  if (kind.value === 'github') {
    return 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300';
  }
  return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400';
});

const starsLabel = computed(() => {
  const stars = Number(props.item.repoMeta?.stars || 0);
  if (!stars) return '';
  if (stars >= 1000) return `${(stars / 1000).toFixed(1)}k`;
  return String(stars);
});

const isNativeAppIcon = computed(() => kind.value === 'app' && Boolean(props.item.customIcon) && !props.item.customBgGradient);

const displayGradient = computed(() => {
  if (props.item.customBgGradient) {
    return props.item.customBgGradient;
  }
  if (isNativeAppIcon.value) {
    return 'transparent';
  }
  return getTechGradient(effectiveTech.value);
});
</script>
