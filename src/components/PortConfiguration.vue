<template>
  <section class="rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 dark:border-zinc-700/70 dark:bg-zinc-800/40 space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <h3 class="text-xs font-semibold text-zinc-800 dark:text-zinc-100">端口配置</h3>
      <span v-if="linked" class="text-[11px] text-zinc-600 dark:text-zinc-400">与启动台同步</span>
    </div>
    <div v-if="staleRoles.length" class="rounded-lg border border-amber-300/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200" role="status">
      <p class="font-semibold">发现无效端口覆盖</p>
      <p class="mt-1 break-words">{{ staleDescription }}。当前启动模式没有对应服务，这些覆盖不会生效。</p>
      <button type="button" :disabled="saving" @click="clearStale" class="oil-btn mt-2 rounded-md border border-amber-600/40 px-2 py-1 font-semibold hover:bg-amber-100 disabled:opacity-50 dark:hover:bg-amber-900/50 cursor-pointer">一键清理无效覆盖</button>
    </div>
    <div v-if="roles.length" class="grid gap-x-3 gap-y-2" :class="roles.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
      <div v-for="role in roles" :key="role.id" class="min-w-0 space-y-1">
        <label class="block space-y-1">
          <span class="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{{ role.id === 'frontend' ? '前端界面' : '后端服务' }}</span>
          <input
            :value="draft[role.id] ?? item[role.custom] ?? ''"
            @input="draft[role.id] = $event.target.value"
            @keydown.enter.prevent="saveDraft"
            :placeholder="String(defaultPort(role) ?? item[role.port] ?? '自动')"
            :title="item.portSources?.[role.id] || ''"
            :disabled="saving"
            :aria-invalid="invalid(role) || Boolean(conflictText(role))"
            inputmode="numeric"
            spellcheck="false"
            class="w-full rounded-lg border bg-white px-2 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-emerald-500 dark:bg-zinc-900 dark:text-zinc-100"
            :class="invalid(role) || conflictText(role) ? 'border-amber-500 dark:border-amber-400' : 'border-zinc-200 dark:border-zinc-700'"
          />
        </label>
        <p v-if="defaultPort(role) != null" class="text-[11px] text-zinc-600 dark:text-zinc-400">默认端口 <span class="font-mono">:{{ defaultPort(role) }}</span></p>
        <p v-if="item.portSources?.[role.id]" :title="item.portSources[role.id]" class="truncate text-[11px] text-zinc-600 dark:text-zinc-400">
          {{ item.portSources[role.id] }}
        </p>
        <p v-if="invalid(role)" class="text-[11px] text-amber-800 dark:text-amber-300">{{ invalidPortMessage }}</p>
        <p v-if="conflictText(role)" class="break-words text-[11px] text-amber-800 dark:text-amber-300">{{ conflictText(role) }}</p>
        <p v-if="syncLabel(role)" class="w-fit max-w-full break-words rounded-md bg-emerald-100/80 px-1.5 py-0.5 text-[11px] font-medium text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200">{{ syncLabel(role) }}</p>
        <p v-else-if="supportNote(role)" class="text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">{{ supportNote(role) }}</p>
        <div class="flex flex-wrap gap-x-2 gap-y-1">
          <button v-if="canRecommend(role)" type="button" :disabled="saving" @click="recommend(role)" class="oil-btn text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-300 cursor-pointer">推荐未配置端口</button>
          <button v-if="item[role.custom] != null || Object.hasOwn(draft, role.id)" type="button" :disabled="saving" @click="restore(role)" class="oil-btn text-[11px] text-zinc-600 hover:underline disabled:opacity-50 dark:text-zinc-300 cursor-pointer">恢复默认<span class="sr-only">（{{ role.label }}）</span></button>
        </div>
      </div>
    </div>
    <p v-if="showProxyHint" class="text-[11px] text-zinc-600 dark:text-zinc-400">修改后端端口也会同步可确认的本机前端代理与环境变量。</p>
    <div v-if="drift" class="space-y-1.5 rounded-lg border border-amber-300/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
      <p class="font-semibold">端口配置与源文件不一致</p>
      <p class="break-words"><span class="font-mono">{{ drift.file || '未知文件' }}</span> · 原端口 {{ drift.originPort ?? '未知' }} · 当前文件端口 {{ drift.currentFilePort ?? '无法读取' }}</p>
      <p v-if="failure" class="break-words">{{ failure }}</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" :disabled="saving" @click="resolveDrift('keep-manual')" class="oil-btn rounded-md border border-amber-600/40 px-2 py-1 font-semibold disabled:opacity-50 cursor-pointer">保留手工修改</button>
        <button type="button" :disabled="saving" @click="resolveDrift('force-restore')" class="oil-btn rounded-md border border-rose-600/40 px-2 py-1 font-semibold text-rose-800 disabled:opacity-50 dark:text-rose-300 cursor-pointer">强制恢复默认</button>
      </div>
    </div>
    <p v-else-if="failure" role="alert" class="break-words text-[11px] text-rose-700 dark:text-rose-300">{{ failure }}</p>
    <p v-if="conflicts.samePortConflict" class="text-[11px] text-amber-800 dark:text-amber-300" role="status">本项目前后端端口重复</p>
    <p v-if="item.healthCheckPortMismatch" class="text-[11px] text-amber-800 dark:text-amber-300">健康检查地址端口与当前自定义端口不一致，请检查探测地址。</p>
    <div v-if="item.needsRestartForPorts" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-amber-800 dark:text-amber-300" role="status">
      <span>端口已修改，重启后生效</span>
      <button v-if="restart" type="button" @click="restart" class="oil-btn font-semibold underline cursor-pointer">重启项目</button>
    </div>
    <p v-if="message" class="text-[11px] text-zinc-600 dark:text-zinc-300" role="status">{{ message }}</p>
    <div v-if="dirtyRoles.length" class="flex justify-end">
      <button type="button" :disabled="saving || roles.some(invalid)" @click="saveDraft" class="oil-btn rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50 cursor-pointer">
        {{ saving ? '保存中' : '保存端口' }}
      </button>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { collectOccupiedPorts, detectConfiguredPortConflicts, getEffectiveBindings, suggestAvailablePort } from '../../shared/portConflictPlanner.js';
import { invalidPortMessage, parsePortDraft, portDraftUpdates, portLaunchMode, portRoleCanOverride, portRoles, portSaveError, previewPortDraft, visiblePortRoles } from '../utils/portConfiguration.js';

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
const failure = ref('');
const drift = ref(null);
const roles = computed(() => visiblePortRoles(props.item));
const dirtyRoles = computed(() => roles.value.filter(({ id }) => id in draft.value).map(({ id }) => id));
const staleRoles = computed(() => Object.keys(props.item.staleInvalidOverrides || {}).filter(id => portRoles.some(role => role.id === id)));
const staleDescription = computed(() => staleRoles.value.map(id => `${portRoles.find(role => role.id === id).label} :${props.item.staleInvalidOverrides[id]}`).join('、'));
watch(() => props.item.id, () => {
  draft.value = {};
  message.value = '';
  failure.value = '';
  drift.value = null;
}, { flush: 'sync' });

const occupied = computed(() => collectOccupiedPorts(props.projects, props.portfolioItems, {
  excludeIds: [props.item.id, props.item.linkedProjectId].filter(Boolean)
}));
const preview = computed(() => previewPortDraft(props.item, draft.value));
const conflicts = computed(() => detectConfiguredPortConflicts(preview.value, occupied.value));
const composeMode = computed(() => portLaunchMode(props.item).startsWith('docker'));
const supportFor = id => (composeMode.value ? props.item.composePortSupport : props.item.localOverrideSupport)?.[id];
const showProxyHint = computed(() => roles.value.length === 2 && props.item.frontendDir !== '' && roles.value.every(({ id, port }) =>
  props.item.rolePresence?.[id] === 'present' || (props.item.rolePresence?.[id] !== 'unknown' && props.item[port] != null)) &&
  ['file-writeback', 'file', 'cli+env', 'env'].includes(supportFor('backend')));

function defaultPort(role) {
  return props.item[role.origin] ?? props.item[role.detected];
}

function syncLabel(role) {
  const writeback = props.item.portWriteback?.[role.id];
  const target = writeback?.target;
  return writeback?.writable && target?.relFile ? `将同步 ${target.relFile}${target.key ? ` (${target.key})` : ''}` : '';
}

function conflictText(role) {
  const names = [...new Set(conflicts.value[`${role.id}Conflicts`].map(({ name }) => name || '其他项目'))];
  return names.length ? `与 ${names.join('、')} 重复` : '';
}

function supportNote(role) {
  const support = supportFor(role.id);
  if (support === 'cli+env') return '启动时注入命令参数与环境变量，不修改源文件。';
  if (support === 'env') return '启动时注入 Compose 环境变量，不修改源文件。';
  if (support === 'env-only') return '仅注入环境变量，是否生效取决于启动命令。';
  if (support === 'fixed' || support === 'unsupported') return '当前启动配置无法自动覆盖该端口。';
  return '';
}

function invalid(role) {
  return role.id in draft.value && parsePortDraft(draft.value[role.id]) === undefined;
}

function canRecommend(role) {
  return portRoleCanOverride(props.item, role.id) && (supportFor(role.id) !== undefined ||
    getEffectiveBindings(preview.value).some((b) => b.role === role.id && b.overridable));
}

function recommend(role) {
  const used = new Set([...occupied.value.keys(), ...getEffectiveBindings(preview.value).map((binding) => binding.port)]);
  const preferred = parsePortDraft(draft.value[role.id]) ?? props.item[role.port] ?? 3000;
  const port = suggestAvailablePort(preferred, used);
  message.value = port === null ? '未找到可推荐的端口' : '已填入推荐端口，保存后应用配置。';
  if (port !== null) draft.value[role.id] = String(port);
}

async function persist(updates, submittedRoles) {
  if (saving.value) return;
  const id = props.item.id;
  saving.value = true;
  message.value = '';
  failure.value = '';
  try {
    const res = Object.keys(updates).length ? await props.save(updates) : true;
    if (props.item.id !== id) return;
    if (res === false || res?.success === false || !res) {
      failure.value = portSaveError(res);
      if (res?.code === 'WRITEBACK_DRIFT' && res.drift) drift.value = res.drift;
      return;
    }
    if (!drift.value || submittedRoles.includes(drift.value.role)) drift.value = null;
    for (const role of submittedRoles) delete draft.value[role];
  } catch (err) {
    if (props.item.id === id) failure.value = portSaveError({ error: err.message });
  } finally {
    saving.value = false;
  }
}

function saveDraft() {
  if (roles.value.some(invalid)) return;
  return persist(portDraftUpdates(props.item, draft.value), dirtyRoles.value);
}

function clearStale() {
  if (!staleRoles.value.length) return;
  return persist({ clearStaleOverrides: staleRoles.value }, []);
}

function resolveDrift(resolution) {
  const role = portRoles.find(({ id }) => id === drift.value?.role);
  if (!role) return;
  return persist({ [role.custom]: null, portSyncResolution: resolution }, [role.id]);
}

function restore(role) {
  return persist({ [role.custom]: null }, [role.id]);
}
</script>
