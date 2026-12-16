import fs from 'node:fs';

export const preferredStartupScripts = ['一键启动.sh', 'start.sh', 'start-mac.sh', 'dev.sh', 'run.sh', 'dev-start.sh'];
const startupName = /^(?:start|dev|run|launch|boot|up)(?:[-_].*)?\.(?:sh|command)$|(?:启动|运行).*\.(?:sh|command)$/i;
const excludedName = /^(?:stop|kill|down|clean|reset|backup|restore|setup|install|init|build|test|deploy|package|release)|(?:停止|关闭|清理|卸载)/i;

export function listStartupScripts(dir) {
  try {
    const names = fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name);
    const exact = preferredStartupScripts.filter(name => names.includes(name));
    return [...exact, ...names.filter(name => !exact.includes(name) && startupName.test(name) && !excludedName.test(name)).sort()];
  } catch {
    return [];
  }
}
