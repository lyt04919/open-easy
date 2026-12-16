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
      <button v-if="job.state === 'failed' && kind !== 'timeout'" @click="$emit('action','retry')">重试</button>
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
const LogsDrawer = defineAsyncComponent(() => import('./detail/LogsDrawer.vue'));
const props = defineProps(['jobs', 'selected', 'owner']);
defineEmits(['select', 'dismiss', 'action']);
const job = computed(() => props.jobs[props.selected]);
const kind = computed(() => job.value?.problem?.kind);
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
.actions button { padding: 5px 10px; border-radius: 8px; background: rgba(115,115,125,.12); }
.actions button:hover { background: #059669; color: white; }
</style>
