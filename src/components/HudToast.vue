<template>
  <div
    class="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-col-reverse items-center space-y-reverse space-y-2 pointer-events-none max-w-[85vw]"
  >
    <transition-group name="oil-toast">
      <div
        v-for="item in toasts"
        :key="item.id"
        :class="toneClasses(item.type)"
        class="flex items-center space-x-2 px-4 py-2 rounded-full shadow-2xl text-xs font-medium backdrop-blur-xl border"
      >
        <component :is="toneIcon(item.type)" class="w-3.5 h-3.5 shrink-0" :class="toneIconColor(item.type)" />
        <span class="tracking-wide truncate max-w-[420px]">{{ item.message }}</span>
      </div>
    </transition-group>
  </div>
</template>

<script setup>
import { ref, onUnmounted } from 'vue';
import { CheckCircle2, AlertTriangle, XCircle, Sparkles } from 'lucide-vue-next';

const toasts = ref([]);
let nextId = 1;
const timers = new Map();

function inferType(ico, explicitType) {
  if (explicitType) return explicitType;
  const s = String(ico || '');
  if (['❌', '✕'].includes(s)) return 'error';
  if (['⚠️', '!', '⏹', '🗑️'].includes(s)) return 'warning';
  if (['✨', '✓', '🟢', '🌐', '💾', '📥', '🎉', '📋'].includes(s)) return 'success';
  return 'info';
}

function toneClasses(type) {
  if (type === 'error') {
    return 'bg-rose-950/90 text-rose-100 border-rose-500/40';
  }
  if (type === 'warning') {
    return 'bg-amber-950/90 text-amber-100 border-amber-500/40';
  }
  if (type === 'success') {
    return 'bg-zinc-900/90 text-white border-emerald-500/35';
  }
  return 'bg-zinc-900/90 text-white border-white/15';
}

function toneIcon(type) {
  if (type === 'error') return XCircle;
  if (type === 'warning') return AlertTriangle;
  if (type === 'success') return CheckCircle2;
  return Sparkles;
}

function toneIconColor(type) {
  if (type === 'error') return 'text-rose-400';
  if (type === 'warning') return 'text-amber-400';
  if (type === 'success') return 'text-emerald-400';
  return 'text-zinc-300';
}

function show(ico, msg, duration = 2400, explicitType = '') {
  const type = inferType(ico, explicitType);
  const existing = toasts.value.find((t) => t.message === msg);
  if (existing) {
    if (timers.has(existing.id)) {
      clearTimeout(timers.get(existing.id));
    }
    existing.icon = ico || '';
    existing.type = type;
    const timer = setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== existing.id);
      timers.delete(existing.id);
    }, duration);
    timers.set(existing.id, timer);
    return;
  }

  const id = nextId++;
  toasts.value.push({ id, icon: ico || '', message: msg, type });
  if (toasts.value.length > 3) {
    const removed = toasts.value.shift();
    if (removed && timers.has(removed.id)) {
      clearTimeout(timers.get(removed.id));
      timers.delete(removed.id);
    }
  }

  const timer = setTimeout(() => {
    toasts.value = toasts.value.filter((t) => t.id !== id);
    timers.delete(id);
  }, duration);
  timers.set(id, timer);
}

onUnmounted(() => {
  for (const t of timers.values()) {
    clearTimeout(t);
  }
  timers.clear();
});

defineExpose({ show });
</script>
