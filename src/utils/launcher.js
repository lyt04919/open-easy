const collator = new Intl.Collator('zh-CN-u-co-pinyin');
const boundaries = [...'阿八擦搭蛾发噶哈击喀垃妈拿哦啪七然撒塌挖昔压匝'];
const initials = 'abcdefghjklmnopqrstwxyz';

function shorthand(text) {
  return text.replace(/\p{Script=Han}/gu, (char) => {
    for (let i = boundaries.length - 1; i >= 0; i--) {
      if (collator.compare(char, boundaries[i]) >= 0) return initials[i];
    }
    return 'a';
  });
}

function match(field, term) {
  if (field === term) return 0;
  if (field.startsWith(term)) return 1;
  if (field.includes(term)) return 2;
  let pos = 0;
  for (const c of term) {
    pos = field.indexOf(c, pos) + 1;
    if (!pos) return 4;
  }
  return 3;
}

export function lastUse(p) {
  return Math.max(p.usage?.openedAt || 0, p.usage?.startedAt || 0);
}

export function searchProjects(list, query) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return list.map((p) => {
    const fields = [p.name, p.tech, p.customTech, p.frontendPort, ...(p.hostPorts || []),
      ...(p.tags || []), p.projectDir?.split('/').filter(Boolean).pop(), p.devCommand,
      p.githubUrl, p.description, p.alias].filter(Boolean).map(v => String(v).toLowerCase());
    const keys = fields.concat(fields.filter(f => /\p{Script=Han}/u.test(f)).map(shorthand));
    const score = Math.max(...terms.map(t => Math.min(4, ...keys.map(f => match(f, t)))));
    return { p, score };
  }).filter(r => r.score < 4).sort((a,b) => a.score - b.score ||
    Number(!!b.p.pinned) - Number(!!a.p.pinned) || lastUse(b.p) - lastUse(a.p) ||
    (b.p.usage?.count || 0) - (a.p.usage?.count || 0)).map(r => r.p);
}

export function mergeProjects(projects, portfolio) {
  const byId = new Map(projects.map(p => [p.id, { ...p }]));
  const extra = [];
  for (const item of portfolio) {
    const p = byId.get(item.linkedProjectId);
    if (p) {
      p.alias = item.name;
      p.tags = [...(p.tags || []), ...(item.tags || [])];
      p.githubUrl ||= item.githubUrl;
    } else extra.push({ ...item, portfolio: true });
  }
  return [...byId.values(), ...extra];
}

export function defaultAction(p) {
  if (p.status === 'starting') return 'progress';
  if (p.configMissing || p.pathMissing || p.issue) return 'diagnose';
  if (p.kind === 'github') return p.githubUrl ? 'web' : 'detail';
  if (p.projectType === 'app' || p.kind === 'app') return 'app';
  if (p.waitingForReady) return 'progress';
  if (p.status === 'running') return p.frontendUrl ? 'web' : 'detail';
  return 'start';
}

export const actionNames = { progress: '查看进度', diagnose: '处理问题', web: '打开', app: '打开', detail: '详情', start: '启动' };

export function diagnose(message, conflict, code) {
  const raw = String(message || '');
  if (code === 'COMMAND_REQUIRED' || code === 'HEALTH_CONFIG_REQUIRED') {
    return { kind: 'config', title: '启动配置待完善', hint: raw };
  }
  if (code === 'PROCESS_EXITED') return { kind: 'process', title: '启动进程已退出', hint: raw };
  if (code === 'READY_TIMEOUT') return { kind: 'timeout', title: '服务尚未就绪', hint: '进程仍在托管中，可查看日志或停止。' };
  if (code === 'PORT_IN_USE' || conflict || /EADDRINUSE|address already in use|port is already allocated|端口.*被占用/i.test(raw)) {
    const port = conflict?.port || raw.match(/(?:端口\s*|:)(\d{2,5})\b/)?.[1];
    return { kind: 'port', title: port ? '端口 ' + port + ' 已被占用' : '端口已被占用', hint: conflict?.details || '请在端口管理中确认占用进程。' };
  }
  if (/项目目录不存在|应用程序路径不存在|未找到 docker-compose|配置文件丢失|路径不存在|需要有效的 docker-compose|未找到项目配置文件/.test(raw))
    return { kind: 'path', title: '找不到项目路径', hint: '检查项目是否已移动或重命名。' };
  if (/Docker 引擎未运行|OrbStack 引擎.*超时|cannot connect to the docker daemon|is the docker daemon running/i.test(raw))
    return { kind: 'docker', title: 'Docker 引擎未就绪', hint: '启动 OrbStack 后重试。' };
  if (/\.env.*(missing|not found|no such file|不存在)|missing.*\.env|env file.*not found/i.test(raw))
    return { kind: 'env', title: '缺少环境配置', hint: '核对项目要求的环境变量和配置文件。' };
  if (/node_modules.*missing|cannot find (module|package)|ModuleNotFoundError|ERR_MODULE_NOT_FOUND/i.test(raw))
    return { kind: 'deps', title: '无法找到依赖或模块', hint: '检查模块路径和已安装的依赖。' };
  if (/服务探活超时|服务探测超时|health check timed out/i.test(raw))
    return { kind: 'timeout', title: '等待服务就绪超时', hint: '检查服务日志，并确认访问地址是否正确。' };
  const runtime = raw.match(/(?:command not found: |spawn )?(node|python3?|go|java|bun|pnpm|npm|yarn)\b.*(?:not found|ENOENT|未安装)|command not found: (node|python3?|go|java|bun|pnpm|npm|yarn)\b/i);
  if (runtime) return { kind: 'runtime', title: '找不到运行工具', hint: '检查 ' + (runtime[1] || runtime[2]) + ' 是否已安装并在终端可用。' };
  return { kind: 'unknown', title: '启动失败', hint: '查看原始错误和日志，确认启动命令。' };
}
