<script setup>
const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(['update']);

function saveTimeout(event) {
  const input = event.target;
  if (input.checkValidity()) {
    emit('update', { readyTimeoutMs: input.value ? Number(input.value) * 1000 : null });
  } else {
    input.reportValidity();
    input.value = props.project.readyTimeoutMs ? props.project.readyTimeoutMs / 1000 : '';
  }
}
</script>

<template>
  <div class="grid grid-cols-2 gap-2 text-xs">
    <label class="flex flex-col gap-1">
      进程模式
      <select
        class="rounded border border-zinc-300 bg-transparent p-1 dark:border-zinc-600"
        :value="project.processMode || 'foreground'"
        @change="emit('update', { processMode: $event.target.value })"
      >
        <option value="foreground">前台服务</option>
        <option value="background">后台启动脚本</option>
      </select>
    </label>
    <label class="flex flex-col gap-1">
      就绪等待（秒）
      <input
        class="rounded border border-zinc-300 bg-transparent p-1 dark:border-zinc-600"
        type="number" min="1" max="600" placeholder="60"
        :value="project.readyTimeoutMs ? project.readyTimeoutMs / 1000 : ''"
        @change="saveTimeout"
      />
    </label>
    <label class="col-span-2 flex flex-col gap-1">
      健康检查地址
      <input
        class="rounded border border-zinc-300 bg-transparent p-1 dark:border-zinc-600"
        placeholder="http://localhost:8080/actuator/health"
        :value="project.healthCheckUrl || ''"
        @change="emit('update', { healthCheckUrl: $event.target.value.trim() })"
      />
    </label>
    <p v-if="project.processMode === 'background'" class="col-span-2 text-zinc-500">填写启动脚本负责启动的本地 HTTP 或 TCP 地址。</p>
  </div>
</template>
