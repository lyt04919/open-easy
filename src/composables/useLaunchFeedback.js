import { ref } from 'vue';
import { diagnose } from '../utils/launcher.js';

export function useLaunchFeedback() {
  const jobs = ref({});
  const visibleId = ref('');
  const timers = new Map();

  function dismiss(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    delete jobs.value[id];
    if (visibleId.value === id) visibleId.value = Object.keys(jobs.value).at(-1) || '';
  }

  function begin(id, project, options = {}) {
    if (jobs.value[id]?.state === 'starting') {
      visibleId.value = id;
      return false;
    }
    dismiss(id);
    jobs.value[id] = { id, project, options, state: 'starting', since: Date.now(), steps: ['检查项目配置'] };
    visibleId.value = id;
    return true;
  }

  function progress(id, message) {
    const job = jobs.value[id];
    if (job?.state === 'starting' && job.steps.at(-1) !== message) job.steps.push(message);
  }

  function finish(id, result, conflict) {
    const job = jobs.value[id];
    if (!job) return;
    if (!result?.success) {
      job.state = 'failed';
      job.error = result?.error || '启动失败';
      job.conflict = result?.conflict || conflict;
      job.problem = diagnose(job.error, job.conflict, result?.code);
      visibleId.value = id;
    } else if (result.ready === false) {
      job.state = 'waiting';
    } else {
      job.state = 'done';
      timers.set(id, setTimeout(() => dismiss(id), 2000));
    }
  }

  function reconcile(id, p) {
    if (jobs.value[id]?.state !== 'waiting') return;
    if (p.readiness === 'timed_out') {
      finish(id, { code: 'READY_TIMEOUT', error: '等待服务就绪超时' });
    } else if (p.readiness === 'failed' || p.status === 'stopped') {
      finish(id, { code: 'PROCESS_EXITED', error: p.readinessError || '等待就绪期间服务已退出，请检查日志。' });
    }
    else if (p.status === 'running' && !p.waitingForReady) finish(id, { success: true });
  }

  return { jobs, visibleId, begin, progress, finish, reconcile, dismiss };
}
