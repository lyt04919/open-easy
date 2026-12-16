<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between px-0.5">
      <div class="flex items-center space-x-2 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
        <Database class="w-3.5 h-3.5 text-zinc-500" />
        <span>已识别数据库微服务 ({{ dbServices.length }})</span>
      </div>
      <button
        v-if="detectedWebAdmin"
        @click="$emit('open-web-admin', detectedWebAdmin.url)"
        class="oil-btn px-2.5 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700 flex items-center space-x-1 cursor-pointer"
        :title="`在浏览器中打开 ${detectedWebAdmin.label} (${detectedWebAdmin.url})`"
      >
        <Globe class="w-3 h-3" />
        <span>打开 {{ detectedWebAdmin.label }}</span>
      </button>
      <span v-else class="text-[11px] text-zinc-500 dark:text-zinc-400">一键调用客户端直连或复制 URI</span>
    </div>

    <div class="space-y-2">
      <div
        v-for="(db, i) in dbServices"
        :key="i"
        class="bg-white dark:bg-zinc-800/90 rounded-xl p-3 border border-zinc-200/80 dark:border-zinc-700 text-[11px] shadow-2xs space-y-2.5"
      >
        <!-- Upper Row: DB info & Main Action Buttons -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center space-x-2 min-w-0">
            <div
              class="w-6 h-6 rounded-lg icon-gloss-light flex items-center justify-center text-white shrink-0"
              :style="{ background: dbIconGradient(db) }"
            >
              <TechIcon v-if="hasTechBrandIcon(db)" :name="dbIconName(db)" :size="14" />
              <Database v-else class="w-3.5 h-3.5" />
            </div>
            <div class="flex items-center space-x-1.5 truncate">
              <span class="font-semibold text-zinc-800 dark:text-zinc-100 truncate">{{ db.name }}</span>
              <span class="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono font-medium shrink-0">({{ db.label }})</span>
              <span
                v-if="db.isOrbDirect"
                class="px-1.5 py-0.5 rounded text-[11px] leading-none font-mono bg-zinc-100 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-600 shrink-0"
                title="容器未暴露宿主机端口，已通过 OrbStack 容器专属域名原生直连"
              >
                OrbStack 内网直连
              </span>
            </div>
          </div>

          <!-- Right Action Buttons -->
          <div class="flex items-center space-x-1 shrink-0">
            <button
              @click="$emit('open-db-client', db)"
              class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-900 cursor-pointer flex items-center space-x-1 shadow-2xs"
              title="唤起本地客户端直连（若容器已休眠将自动按需唤醒）"
            >
              <Link2 class="w-3 h-3" />
              <span>客户端</span>
            </button>

            <button
              @click="$emit('open-db-terminal', db)"
              :disabled="openingDbTerminal === db.name"
              class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-600 cursor-pointer flex items-center space-x-1 font-mono shadow-2xs"
              title="在原生终端中打开免密直连命令行 (psql / mysql / redis-cli / mongosh)"
            >
              <Terminal class="w-3 h-3" />
              <span>{{ openingDbTerminal === db.name ? '唤起中' : '命令行' }}</span>
            </button>

            <button
              v-if="db.type === 'postgres' || db.type === 'mysql' || db.type === 'mariadb'"
              @click="$emit('restore-db', db)"
              :disabled="!!dumpingDb || !!restoringDb"
              class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-700/60 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-600 shrink-0 cursor-pointer flex items-center space-x-1"
              title="选择本地 .sql 文件并恢复导入至数据库"
            >
              <Download class="w-3 h-3" />
              <span>{{ restoringDb === db.name ? '恢复中' : '恢复' }}</span>
            </button>

            <button
              v-if="db.type === 'postgres' || db.type === 'mysql' || db.type === 'mariadb'"
              @click="$emit('dump-db', db)"
              :disabled="!!dumpingDb || !!restoringDb"
              class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-700/60 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-600 shrink-0 cursor-pointer flex items-center space-x-1"
              title="一键将数据库备份导出为 SQL 脚本至 Downloads 目录"
            >
              <Upload class="w-3 h-3" />
              <span>{{ dumpingDb === db.name ? '备份中' : '备份' }}</span>
            </button>

            <button
              v-if="db.type === 'postgres' || db.type === 'mysql' || db.type === 'mariadb'"
              @click="toggleHistory(db.name)"
              class="oil-btn px-2 py-1 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-700/60 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-600 shrink-0 cursor-pointer flex items-center space-x-1"
              title="查看历史 SQL 备份快照"
            >
              <History class="w-3 h-3" />
              <span>快照</span>
            </button>
          </div>
        </div>

        <!-- Lower Row: Masked URI with Eye Toggle + Segmented Copy Capsule -->
        <div class="flex items-center justify-between pt-1.5 border-t border-zinc-100 dark:border-zinc-700/50 gap-2">
          <div class="flex items-center space-x-1.5 truncate max-w-[58%]">
            <span class="text-[11px] text-zinc-600 dark:text-zinc-300 font-mono truncate select-all" :title="getDisplayUri(db)">
              {{ getDisplayUri(db) }}
            </span>
            <button
              @click="$emit('toggle-password', db.name)"
              class="oil-btn text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200 cursor-pointer shrink-0"
              :title="showDbPasswords[db.name] ? '点击隐藏明文密码' : '点击显示明文密码'"
              :aria-label="showDbPasswords[db.name] ? '隐藏明文密码' : '显示明文密码'"
            >
              <EyeOff v-if="showDbPasswords[db.name]" class="w-3.5 h-3.5" />
              <Eye v-else class="w-3.5 h-3.5" />
            </button>
          </div>

          <div class="inline-flex items-center rounded-lg bg-zinc-100 dark:bg-zinc-700/60 p-0.5 text-[11px] font-medium border border-zinc-200/80 dark:border-zinc-700 shrink-0">
            <button
              @click="$emit('copy-text', db.uri, `uri_${db.name}`, '连接串')"
              class="oil-btn px-1.5 py-0.5 rounded hover:bg-white dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 cursor-pointer"
            >
              {{ copiedField === `uri_${db.name}` ? '✓ 已复制' : '复制 URI' }}
            </button>

            <template v-if="db.jdbcUrl || db.type === 'postgres' || db.type === 'mysql' || db.type === 'mariadb'">
              <span class="text-zinc-300 dark:text-zinc-500">|</span>
              <button
                @click="$emit('copy-text', db.jdbcUrl || db.uri, `jdbc_${db.name}`, 'JDBC URL')"
                class="oil-btn px-1.5 py-0.5 rounded hover:bg-white dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                title="复制 Java 适用标准 JDBC 连接 URL"
              >
                {{ copiedField === `jdbc_${db.name}` ? '✓ 已复制' : '复制 JDBC' }}
              </button>
            </template>

            <template v-if="db.password">
              <span class="text-zinc-300 dark:text-zinc-500">|</span>
              <button
                @click="$emit('copy-text', db.password, `pass_${db.name}`, '密码')"
                class="oil-btn px-1.5 py-0.5 rounded hover:bg-white dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                title="单独复制该数据库明文密码"
              >
                {{ copiedField === `pass_${db.name}` ? '✓ 已复制' : '复制密码' }}
              </button>
            </template>
          </div>
        </div>

        <!-- Backup Snapshots History Drawer -->
        <div
          v-if="expandedHistory[db.name]"
          class="pt-2 border-t border-zinc-100 dark:border-zinc-700/60 space-y-1.5"
        >
          <div class="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>历史 SQL 备份快照 (~/Downloads/open-easy-dumps)</span>
            <button @click="loadBackups(db.name)" class="oil-btn hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer">
              刷新
            </button>
          </div>

          <div v-if="(backupsByDb[db.name] || []).length === 0" class="text-[11px] text-zinc-500 dark:text-zinc-400 py-1.5">
            暂无该服务的 SQL 备份快照，点击上方「备份」即可生成。
          </div>

          <div
            v-for="bk in backupsByDb[db.name] || []"
            :key="bk.filePath"
            class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-700/60 text-[11px]"
          >
            <div class="min-w-0 pr-2">
              <div class="font-mono text-zinc-700 dark:text-zinc-200 truncate"><span v-if="bk.legacy" class="text-amber-600">旧版 · 项目未知 </span>{{ bk.fileName }}</div>
              <div class="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                {{ formatSize(bk.sizeBytes) }} · {{ formatTime(bk.mtimeMs) }}
              </div>
            </div>
            <div class="flex items-center space-x-1 shrink-0">
              <button
                @click="$emit('restore-backup-file', { db, filePath: bk.filePath })"
                :disabled="!!dumpingDb || !!restoringDb"
                class="oil-btn px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
              >
                恢复…
              </button>
              <button
                @click="revealBackup(bk.filePath)"
                class="oil-btn px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                title="在访达中定位"
              >
                访达
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import {
  Database,
  Globe,
  Link2,
  Terminal,
  Download,
  Upload,
  History,
  Eye,
  EyeOff
} from 'lucide-vue-next';
import { maskUriPassword } from '../../utils/runtimeUtils.js';
import TechIcon from '../TechIcon.vue';
import { getTechGradient } from '../../utils/techPresets.js';

function hasTechBrandIcon(db) {
  return /^(postgres|postgresql|mysql|mariadb|redis)$/i.test(db?.type || '');
}

function dbIconName(db) {
  const t = String(db?.type || '').toLowerCase();
  if (t === 'mariadb') return 'mysql';
  if (t === 'postgresql') return 'postgres';
  return t;
}

function dbIconGradient(db) {
  return hasTechBrandIcon(db)
    ? getTechGradient(dbIconName(db))
    : 'linear-gradient(135deg, #059669, #047857)';
}

const props = defineProps({
  composePath: String,
  dbServices: { type: Array, default: () => [] },
  detectedWebAdmin: { type: Object, default: null },
  openingDbTerminal: { type: String, default: '' },
  restoringDb: { type: String, default: '' },
  dumpingDb: { type: String, default: '' },
  showDbPasswords: { type: Object, default: () => ({}) },
  copiedField: { type: String, default: '' }
});

const emit = defineEmits([
  'open-web-admin',
  'open-db-client',
  'open-db-terminal',
  'restore-db',
  'dump-db',
  'restore-backup-file',
  'toggle-password',
  'copy-text'
]);

const expandedHistory = ref({});
const backupsByDb = ref({});

function getDisplayUri(db) {
  if (!db?.uri) return '';
  if (props.showDbPasswords[db.name]) {
    return db.uri;
  }
  return maskUriPassword(db.uri);
}

async function loadBackups(serviceName) {
  if (!window.electronAPI?.listDatabaseBackups) return;
  try {
    const res = await window.electronAPI.listDatabaseBackups(props.composePath, serviceName);
    if (res && res.success) {
      backupsByDb.value = { ...backupsByDb.value, [serviceName]: res.backups || [] };
    }
  } catch {}
}

function toggleHistory(serviceName) {
  const next = !expandedHistory.value[serviceName];
  expandedHistory.value = { ...expandedHistory.value, [serviceName]: next };
  if (next) {
    loadBackups(serviceName);
  }
}

watch(() => props.dumpingDb, (current, previous) => {
  if (!current && previous && expandedHistory.value[previous]) loadBackups(previous);
});

async function revealBackup(filePath) {
  if (window.electronAPI?.revealBackupFile) {
    await window.electronAPI.revealBackupFile(filePath);
  }
}

function formatSize(bytes) {
  if (!bytes) return '0B';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
}

function formatTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
</script>
