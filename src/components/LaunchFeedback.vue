<template>
  <aside v-if="job" class="fixed bottom-11 left-1/2 -translate-x-1/2 z-40 w-[min(92vw,610px)] rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-zinc-900 shadow-2xl p-4 text-xs max-h-[65vh] overflow-auto window-no-drag">
    <div v-if="Object.keys(jobs).length > 1" class="flex gap-2 overflow-auto pb-3">
      <button v-for="entry in jobs" :key="entry.id" :class="entry === job ? 'font-semibold text-emerald-600' : 'opacity-70'" @click="$emit('select', entry.id)">
        {{ entry.project.name }} · {{ labels[entry.state] }}
      </button>
    </div>
    <div class="flex items-center gap-2" aria-live="polite">
      <span class="size-2 rounded-full" :class="colors[job.state]"></span>
      <strong class="truncate text-sm">{{ job.project.name }}</strong>
      <span>{{ labels[job.state] }}</span>
      <span v-if="job.state === 'starting'" class="tabular-nums text-zinc-500">{{ Math.max(0, Math.floor((now - job.since)/1000)) }}s</span>
      <button class="ml-auto" @click="$emit('select', '')">收起</button>
      <button v-if="job.state === 'failed'" @click="$emit('dismiss', job.id)">关闭</button>
    </div>
    <div v-if="job.problem" class="pt-3">
      <strong>{{ job.problem.title }}</strong>
      <p class="mt-1 opacity-80">{{ job.problem.hint }}</p>
      <p v-if="owner">占用项目：{{ owner.name }}</p>
    </div>
    <ol v-else-if="job.state === 'starting'" class="mt-3 space-y-1.5">
      <li v-for="(step,i) in job.steps" :key="i" class="truncate">{{ i === job.steps.length - 1 ? '◌' : '✓' }} {{ step }}</li>
    </ol>
    <p v-else-if="job.state === 'waiting'" class="mt-2">服务尚未就绪，后台会继续探测。</p>
    <form v-if="portTarget" class="mt-3 space-y-2 rounded-xl border border-emerald-600/25 bg-emerald-500/5 p-3" @submit.prevent="retryWithPort">
      <strong class="block text-sm">{{ portTarget.overridable ? '更换端口并重试' : '处理端口冲突' }}</strong>
      <div class="flex flex-wrap items-center gap-2">
        <select v-if="initialTarget.ambiguous" v-model="selectedRole" aria-label="修改的端口角色" :disabled="busy" class="port-field">
          <option v-for="role in roleChoices" :key="role.id" :value="role.id">{{ role.label }}</option>
        </select>
        <span v-else-if="portRole">{{ portRole.label }}</span>
        <span v-else-if="portTarget.source">{{ portTarget.source }}</span>
        <span v-if="portTarget.conflictPort" class="font-mono text-zinc-600 dark:text-zinc-400">被占用 :{{ portTarget.conflictPort }}</span>
        <span v-if="portTarget.currentPort && portTarget.currentPort !== portTarget.conflictPort" class="font-mono text-zinc-600 dark:text-zinc-400">当前 :{{ portTarget.currentPort }}</span>
      </div>
      <template v-if="portTarget.overridable">
        <div class="flex flex-wrap items-center gap-2">
          <input v-model="portDraft" @input="automaticDraft = false" type="text" inputmode="numeric" aria-label="新端口" :aria-invalid="Boolean(portError)" :aria-describedby="portError ? 'launch-port-error' : undefined" :disabled="busy" placeholder="新端口" class="port-field w-24 font-mono" />
          <button type="button" class="secondary-action" :disabled="busy" @click="recommendPort(newPort)">换一个</button>
          <button type="submit" class="primary-action" :disabled="busy || Boolean(portError)">
            {{ busy ? '保存并启动中…' : newPort ? `改用 :${newPort} 并重试` : '改用新端口并重试' }}
          </button>
        </div>
        <p v-if="portError" id="launch-port-error" aria-live="polite" class="text-rose-700 dark:text-rose-400">{{ portError }}</p>
      </template>
      <template v-else>
        <p v-if="!portTarget.role">{{ portTarget.source ? '此端口属于固定服务映射，无法直接更换' : '此端口未匹配到可更换的前后端端口' }}。请前往端口管理释放占用，或调整服务配置。</p>
        <p v-else-if="portTarget.docker">{{ job.project.composePortSupport?.[portTarget.role] === 'fixed' ? '当前 Compose 为固定端口映射' : '当前 Compose 端口映射不可自动修改' }}，请改为开发模式或在 Compose 中使用 <code>${VAR}</code>。</p>
        <p v-else>当前本地启动命令不支持自动覆盖此端口，请检查启动命令与端口配置。</p>
        <button type="button" class="secondary-action" @click="emit('action', 'port-settings')">打开端口设置</button>
      </template>
      <div v-if="job.portSaveFailure" role="alert" class="space-y-1 break-words text-rose-700 dark:text-rose-400">
        <p>{{ portSaveError(job.portSaveFailure) }}</p>
        <p v-if="job.portSaveFailure.code === 'WRITEBACK_DRIFT' && job.portSaveFailure.drift" class="font-mono">
          {{ job.portSaveFailure.drift.file }} · 原端口 {{ job.portSaveFailure.drift.originPort ?? '未知' }} · 当前 {{ job.portSaveFailure.drift.currentFilePort ?? '无法读取' }}
        </p>
        <button v-if="job.portSaveFailure.code === 'WRITEBACK_DRIFT' || job.portSaveFailure.code === 'PORT_RETRY_CONTEXT_MISMATCH'" type="button" class="secondary-action" @click="emit('action', 'port-settings')">检查端口设置</button>
      </div>
    </form>
    <div v-if="kind === 'config' && (job.project.hasCompose || job.project.composePath)" class="mt-3">
      <button class="primary-action" :disabled="busy" @click="emit('action', 'switch-docker')">切回成品模式 (Docker) 并启动</button>
    </div>
    <div v-if="job.state !== 'done'" class="actions flex flex-wrap gap-2 mt-3">
      <template v-if="kind === 'port'">
        <button v-if="job.conflict?.openUrl" @click="$emit('action','open-existing')">打开现有服务</button>
        <button v-if="owner" @click="$emit('action','owner')">查看占用项目</button>
        <button @click="$emit('action','ports')">端口管理</button>
      </template>
      <button v-if="kind === 'config'" @click="$emit('action','settings')">项目设置</button>
      <button v-if="kind === 'timeout'" @click="$emit('action','stop')">停止</button>
      <button v-if="kind === 'docker'" @click="$emit('action','docker')">启动引擎</button>
      <button v-if="kind === 'path'" @click="$emit('action','path')">重新定位</button>
      <button v-if="kind === 'env' && (job.project.projectDir || job.project.composePath)" @click="$emit('action','env')">环境变量</button>
      <button v-if="requirement" @click="showRequirement = !showRequirement">{{ kind === 'deps' ? '查看安装命令' : '查看环境要求' }}</button>
      <button v-if="job.project.projectDir || job.project.composePath" @click="$emit('action','terminal')">打开终端</button>
      <button v-if="job.state === 'waiting'" @click="$emit('select','')">继续等待</button>
      <button v-if="job.state === 'failed' && kind !== 'timeout'" :disabled="busy" @click="$emit('action','retry')">重试</button>
      <button v-else-if="job.state !== 'failed'" @click="$emit('action','stop')">停止</button>
      <button @click="expanded = !expanded">{{ expanded ? '收起日志' : job.error ? '原始错误与日志' : '查看日志' }}</button>
      <button v-if="job.error" @click="copyError">{{ copied ? '已复制' : '复制错误' }}</button>
    </div>
    <p v-if="showRequirement" class="select-text mt-3">{{ requirement }}</p>
    <div v-if="expanded" class="mt-3">
      <pre class="whitespace-pre-wrap break-all mb-2 select-text">{{ job.error }}</pre>
      <LogsDrawer :key="job.id" :project="{ ...job.project, id: job.id, status: job.state === 'waiting' ? 'running' : job.state }" :show="true" @close="expanded = false" />
    </div>
  </aside>
</template>

<script setup>
import { ref, computed, watch, onUnmounted, defineAsyncComponent } from 'vue';
import { invalidPortMessage, parsePortDraft, portLaunchMode, portRetryOccupiedSet, portRoles, portSaveError, resolvePortConflictTarget, suggestPortRetry, visiblePortRoles } from '../utils/portConfiguration.js';

const LogsDrawer = defineAsyncComponent(() => import('./detail/LogsDrawer.vue'));
const props = defineProps(['jobs', 'selected', 'owner', 'projects', 'portfolioItems', 'conflicts', 'busy']);
const emit = defineEmits(['select', 'dismiss', 'action']);
const job = computed(() => props.jobs[props.selected]);
const kind = computed(() => job.value?.problem?.kind);
const selectedRole = ref('');
const portDraft = ref('');
const automaticDraft = ref(true);
const attemptedProject = computed(() => job.value && ({ ...job.value.project, launchMode: job.value.options?.launchMode || job.value.project.launchMode }));
const initialTarget = computed(() => kind.value === 'port' ? resolvePortConflictTarget(attemptedProject.value, job.value.conflict, job.value.error) : null);
const roleTarget = role => resolvePortConflictTarget(attemptedProject.value, { ...job.value.conflict, role }, job.value.error);
const roleChoices = computed(() => kind.value === 'port' ? visiblePortRoles(attemptedProject.value).filter(({ id }) => {
  const target = roleTarget(id);
  return target.role === id && target.overridable;
}) : []);
const portTarget = computed(() => {
  const initial = initialTarget.value;
  if (!initial?.ambiguous || !selectedRole.value || selectedRole.value === initial.role) return initial;
  return roleTarget(selectedRole.value);
});
const portRole = computed(() => portRoles.find(({ id }) => id === portTarget.value?.role));
const occupied = computed(() => portRetryOccupiedSet(props.projects, props.portfolioItems, props.conflicts, initialTarget.value?.conflictPort, attemptedProject.value));
const newPort = computed(() => parsePortDraft(portDraft.value));
const portError = computed(() => !newPort.value ? invalidPortMessage
  : occupied.value.has(newPort.value) || newPort.value === portTarget.value?.currentPort ? '此端口已被占用或已配置，请使用其他端口' : '');

function recommendPort(after) {
  automaticDraft.value = true;
  portDraft.value = String(suggestPortRetry(portTarget.value, occupied.value, after) ?? '');
}

function retryWithPort() {
  const target = portTarget.value;
  if (props.busy || portError.value || !target?.overridable || !target.currentPort) return;
  emit('action', 'switch-port', {
    role: target.role, port: newPort.value,
    portRetryContext: { targetMode: portLaunchMode(attemptedProject.value), role: target.role, expectedPort: target.currentPort }
  });
}

watch([job, initialTarget], () => {
  selectedRole.value = initialTarget.value?.role || '';
  portDraft.value = '';
  if (initialTarget.value?.overridable) recommendPort();
}, { immediate: true });
watch(selectedRole, () => { if (portTarget.value?.overridable) recommendPort(); });
watch(occupied, () => {
  if (portTarget.value?.overridable && automaticDraft.value && !props.busy && (!newPort.value || occupied.value.has(newPort.value))) recommendPort();
});
const labels = { starting: '启动中', done: '启动成功', waiting: '等待就绪', failed: '需要处理' };
const colors = { starting: 'bg-amber-400', done: 'bg-emerald-500', waiting: 'bg-orange-500', failed: 'bg-rose-500' };
const showRequirement = ref(false);
const requirement = computed(() => {
  if (kind.value === 'runtime') return job.value.problem.hint + ' 当前命令：' + (job.value.project.devCommand || job.value.error);
  if (kind.value !== 'deps') return '';
  const manager = job.value.project.devCommand?.match(/\b(npm|pnpm|yarn|bun)\b/)?.[1];
  if (manager) return '确认依赖清单后，在项目目录执行 ' + manager + ' install';
  if (/ModuleNotFoundError/.test(job.value.error)) return '若项目包含 requirements.txt，在对应虚拟环境执行 python3 -m pip install -r requirements.txt';
  return '';
});
const now = ref(Date.now());
const expanded = ref(false);
const copied = ref(false);
async function copyError() {
  await navigator.clipboard.writeText(job.value.error);
  copied.value = true;
}
watch(job, () => { showRequirement.value = false; expanded.value = false; copied.value = false; });
let timer;
watch(() => job.value?.state, state => {
  clearInterval(timer);
  if (state === 'starting') timer = setInterval(() => { now.value = Date.now(); }, 1000);
}, { immediate: true });
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
button { cursor: pointer; white-space: nowrap; }
.actions button, .secondary-action, .primary-action { padding: 5px 10px; border-radius: 8px; }
.actions button, .secondary-action { background: rgba(115,115,125,.12); }
.actions button:hover:not(:disabled), .secondary-action:hover:not(:disabled), .primary-action { background: #047857; color: white; }
.primary-action { font-weight: 600; }
.primary-action:hover:not(:disabled) { background: #065f46; }
button:disabled { opacity: .55; cursor: not-allowed; }
.port-field { padding: 4px 8px; border: 1px solid rgba(115,115,125,.45); border-radius: 8px; background: transparent; }
</style>
