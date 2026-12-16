<template>
  <section class="rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 dark:border-zinc-700/70 dark:bg-zinc-800/40 space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <h3 class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">端口配置</h3>
      <span v-if="linked" class="text-[11px] text-zinc-600 dark:text-zinc-400">与启动台同步</span>
    </div>
    <div class="grid grid-cols-2 gap-x-3 gap-y-2">
      <div v-for="role in portRoles" :key="role.id" class="min-w-0 space-y-1">
        <label class="block space-y-1">
          <span class="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{{ role.label }}</span>
          <input
            :value="draft[role.id] ?? item[role.custom] ?? ''"
            @input="draft[role.id] = $event.target.value"
            @keydown.enter.prevent="saveDraft"
            :placeholder="String(item[role.detected] ?? item[role.port] ?? '自动')"
            :title="item.portSources?.[role.id] || ''"
            :disabled="saving"
            :aria-invalid="invalid(role) || Boolean(conflictText(role))"
            inputmode="numeric"
            spellcheck="false"
            class="w-full rounded-lg border bg-white px-2 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-emerald-500 dark:bg-zinc-900 dark:text-zinc-100"
            :class="invalid(role) || conflictText(role) ? 'border-amber-500 dark:border-amber-400' : 'border-zinc-200 dark:border-zinc-700'"
          />
        </label>
        <p v-if="item.portSources?.[role.id]" :title="item.portSources[role.id]" class="truncate text-[11px] text-zinc-600 dark:text-zinc-400">
          {{ item.portSources[role.id] }}
        </p>
        <p v-if="invalid(role)" class="text-[11px] text-amber-800 dark:text-amber-300">{{ invalidPortMessage }}</p>
        <p v-if="conflictText(role)" class="break-words text-[11px] text-amber-800 dark:text-amber-300">{{ conflictText(role) }}</p>
        <p v-if="supportNote(role)" class="text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">{{ supportNote(role) }}</p>
        <div class="flex flex-wrap gap-x-2 gap-y-1">
          <button v-if="canRecommend(role)" type="button" :disabled="saving" @click="recommend(role)" class="oil-btn text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-300 cursor-pointer">推荐未配置端口</button>
          <button v-if="item[role.custom] != null || Object.hasOwn(draft, role.id)" type="button" :disabled="saving" @click="restore(role)" class="oil-btn text-[11px] text-zinc-600 hover:underline disabled:opacity-50 dark:text-zinc-300 cursor-pointer">恢复默认<span class="sr-only">（{{ role.label }}）</span></button>
        </div>
      </div>
    </div>
    <p v-if="conflicts.samePortConflict" class="text-[11px] text-amber-800 dark:text-amber-300" role="status">本项目前后端端口重复</p>
    <p v-if="item.healthCheckPortMismatch" class="text-[11px] text-amber-800 dark:text-amber-300">健康检查地址端口与当前自定义端口不一致，请检查探测地址。</p>
    <div v-if="item.needsRestartForPorts" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-amber-800 dark:text-amber-300" role="status">
      <span>端口已修改，重启后生效</span>
      <button v-if="restart" type="button" @click="restart" class="oil-btn font-semibold underline cursor-pointer">重启项目</button>
    </div>
    <p v-if="message" class="text-[11px] text-zinc-600 dark:text-zinc-300" role="status">{{ message }}</p>
    <div v-if="Object.keys(draft).length" class="flex justify-end">
      <button type="button" :disabled="saving || portRoles.some(invalid)" @click="saveDraft" class="oil-btn rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50 cursor-pointer">
        {{ saving ? '保存中' : '保存端口' }}
      </button>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { collectOccupiedPorts, detectConfiguredPortConflicts, getEffectiveBindings, suggestAvailablePort } from '../../shared/portConflictPlanner.js';
import { invalidPortMessage, parsePortDraft, portDraftUpdates, portRoles, previewPortDraft } from '../utils/portConfiguration.js';

const props = defineProps({
  item: { type: Object, required: true },
  projects: { type: Array, default: () => [] },
  portfolioItems: { type: Array, default: () => [] },
  linked: Boolean,
  save: { type: Function, required: true },
  restart: { type: Function, default: null }
});

const draft = ref({});
const saving = ref(false);
const message = ref('');
watch(() => props.item.id, () => {
  draft.value = {};
  message.value = '';
}, { flush: 'sync' });

const occupied = computed(() => collectOccupiedPorts(props.projects, props.portfolioItems, {
  excludeIds: [props.item.id, props.item.linkedProjectId].filter(Boolean)
}));
const preview = computed(() => previewPortDraft(props.item, draft.value));
const conflicts = computed(() => detectConfiguredPortConflicts(preview.value, occupied.value));
const composeMode = computed(() => (props.item.launchMode || (props.item.composePath ? 'docker' : 'local')).startsWith('docker'));

function conflictText(role) {
  const names = [...new Set(conflicts.value[`${role.id}Conflicts`].map(({ name }) => name || '其他项目'))];
  return names.length ? `与 ${names.join('、')} 重复` : '';
}

function supportNote(role) {
  if (composeMode.value && props.item.composePortSupport?.[role.id] === 'fixed') {
    return 'Compose 端口固定；自定义值仅用于开发模式。若需覆盖，请在 Compose 中使用 ${VAR}。';
  }
  if (!composeMode.value) {
    const support = props.item.localOverrideSupport?.[role.id];
    if (support === 'env-only') return '仅注入环境变量，是否生效取决于启动命令。';
    if (support === 'unsupported') return '当前启动命令不支持自动覆盖。';
  }
  return '';
}

function invalid(role) {
  return Object.hasOwn(draft.value, role.id) && parsePortDraft(draft.value[role.id]) === undefined;
}

function canRecommend(role) {
  if (composeMode.value) return props.item.composePortSupport?.[role.id] === 'env';
  return ['cli+env', 'env-only'].includes(props.item.localOverrideSupport?.[role.id]) ||
    getEffectiveBindings(preview.value).some((b) => b.role === role.id && b.overridable);
}

function recommend(role) {
  const used = new Set([...occupied.value.keys(), ...getEffectiveBindings(preview.value).map((binding) => binding.port)]);
  const preferred = parsePortDraft(draft.value[role.id]) ?? props.item[role.port] ?? 3000;
  const port = suggestAvailablePort(preferred, used);
  message.value = port === null ? '未找到可推荐的端口' : '已填入推荐端口，保存后应用配置。';
  if (port !== null) draft.value[role.id] = String(port);
}

async function persist(updates, roles) {
  if (saving.value) return;
  const id = props.item.id;
  saving.value = true;
  message.value = '';
  try {
    if (!Object.keys(updates).length || await props.save(updates)) {
      if (props.item.id === id) for (const role of roles) delete draft.value[role];
    }
  } finally {
    saving.value = false;
  }
}

function saveDraft() {
  if (portRoles.some(invalid)) return;
  return persist(portDraftUpdates(props.item, draft.value), Object.keys(draft.value));
}

function restore(role) {
  draft.value[role.id] = '';
  return persist({ [role.custom]: null }, [role.id]);
}
</script>
