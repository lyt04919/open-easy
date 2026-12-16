# 端口修改自动回写项目文件、前后端代理联动与防误导定稿设计（v2.2.0）

- **日期**：2026-12-16
- **状态**：已定稿（已吸收「程序员」只读审核 B1–B8 与 2 项兼容性建议）
- **基线**：`main` @ `ae3f0da`（v2.1.1）
- **目标版本**：v2.2.0

---

## 1. 问题背景与总体原则

v2.1.0 / v2.1.1 已实现前后端端口识别、静态冲突规划与冲突弹窗换端口，但在实际项目（如 `GuobeiLedger`、硬编码 Compose、前后端联调项目）中存在三类核心缺口：
1. **改完端口只留在 Open-Easy 配置中，源文件未同步**：`start-mac.sh`、`docker-compose.yml`、`.env`、`application.yml` / `.properties`、`vite.config.*` 等硬编码或变量默认端口未被就地改写；手工或重新探测启动时仍绑定旧端口，且 v2.1.1 将脚本/固定端口标为 `unsupported`/`fixed` 导致用户无法在 UI 直接修改。
2. **后端改端口后，前端代理/环境变量未联动**：后端改端口后，`vite.config.ts` / `nuxt.config.*` / Nginx / `.env*` 中的本机后端代理地址仍指向旧端口，导致前端页面能打开却无法请求后端或白屏。
3. **单角色残留无效覆盖与浏览器提前放行**：如 `GuobeiLedger`（仅后端 `18080`）历史残留 `customFrontendPort: 3034` 时，`PortConfiguration.vue` 误渲染前端输入框、`planLocalLaunch` 让 `3034` 进入 `activeRoles` 并劫持 `entryPort`、`ProjectDetailModal.vue` 重复展示 `后端 :18080`；且部分启动路径未核对入口绑定归属就提前打开浏览器。

**核心设计契约（B1–B8 加固）**：
- **命令跟随的精确定位（B1）**：写回目标必须严格绑定当前模式与实际 `devCommand` / `cwd` / `composePath` / `overrideFile`，按物理文件合并补丁，共享 key、重复定义或无法证明被消费的字段一律拒写。
- **Compose 逐文件来源与写后重解析校验（B2）**：保留 base 与 override 的节点来源，明确区分 `.env` 已定义、YAML 字面默认、无默认 `${VAR}` 与 `process.env` 遮蔽四种状态，写入前在内存中重新解析完整组合校验。
- **进程内补偿写入事务（B3）**：明确为进程内串行补偿（非跨进程崩溃原子）；文件写入、代理同步与 Store 持久化共享补偿生命周期，Store 失败同样触发磁盘文件全量回滚，随后强制失效全部探测缓存并重探测。
- **可信原始基线与用户漂移检测（B4）**：`portWritebackOrigins` 仅由主进程可信事务维护并剥离外部传入；连续改端口保留原始默认，恢复默认时逐目标核验文件哈希与当前值，发现用户手工修改或迁移时返回明确冲突而非静默覆盖。
- **语法上下文敏感的代理同步（B5）**：仅修改前端根目录边界内可证明消费后端宿主机端口的配置节点，结合 `new URL()` 严格校验，与端口回写共享同一文件补丁与回滚栈。
- **统一能力模型与不可变快照（B6）**：文件可写角色统一纳入规划与冲突重试，Compose 快照按 `composePath::overrideFile` 记录执行前捕获的不可变逐服务映射。
- **三态角色与独立清理（B7）**：区分 `'present' | 'absent' | 'unknown'`，隐藏不存在的角色，独立提供陈旧覆盖清理；冲突重试显式透传 `targetMode`。
- **统一自动开浏览器门禁（B8）**：三处自动开浏览器通道共用 `launchToken` + 实际入口连通与进程/容器归属校验。

---

## 2. 命令跟随的文件定位与写回引擎（`electron/services/portFileSync.js`）

### 2.1 探测兼容与定位（落实 B1）

1. **保持 `portDetector.js` 现有 API 不变**：
   - `readPortConfig(root, file)` 原签名与返回值（文本）保持完全不变，不破坏既有单测；
   - 新增导出 `invalidatePortCache(projectDir?)`：传入目录时清除对应规范路径/原始路径缓存，未传时清空全部缓存。
2. **命令跟随的目标解析器 `resolvePortWritebackTargets`**：
   - 不从 `portDetector` 打分结果反推写入文件，而是按本次实际启动计划上下文（`mode`、`projectDir`、`devCommand`、`composePath`、`overrideFile`、`localDetected`、`composeInspected`、`processEnv`）精确解析每侧（`frontend` / `backend`）的**生效源定位**：
     ```js
     {
       writable: boolean,
       supportKind: 'file' | 'env' | 'cli+env' | 'env-only' | 'unsupported' | 'none',
       reason: string,           // 不可写时给出明确人类可读原因
       contextKey: string,       // 绑定 mode + cmd/composePath + overrideFile 的上下文指纹
       target: null | {
         kind: 'script-var' | 'script-arg' | 'dotenv' | 'compose-env' | 'compose-port' | 'yaml-nested' | 'properties' | 'package-script' | 'js-ts-config' | 'angular-json' | 'python-arg' | 'go-const' | 'rust-toml',
         file: string,           // canonical 绝对路径
         relFile: string,        // 相对 projectDir 路径
         serviceName?: string,   // Compose 服务名
         key?: string,           // 变量/配置键名
         rawToken: string,       // 原始匹配片段或整行 token（用于精准替换与哈希校验）
         expectedToken?: string, // 含引号/前缀或完整属性上下文
         startOffset: number,    // 原文件字节/字符起始偏移
         endOffset: number,      // 原文件结束偏移
         currentPort: number,    // 解析前端口
         fileSha256: string      // 定位时刻原文 SHA-256 指纹
       }
     }
     ```
   - **严格防误写判定（B1）**：
     - 根据 `devCommand` 提取真正执行的脚本文件名 / `npm --prefix` / `cd <subDir>` 工作目录；若命令执行的是 `start-mac.sh`，只定位 `start-mac.sh` 及其明确加载的 `.env*` 中且确实被命令参数消费的变量（如 `--server.port="$APP_PORT"` 中的 `APP_PORT="18080"`），**不触碰同目录未被该命令消费的其他脚本**。
     - 同一 `.env` 文件中两个不同键（例如 `FRONTEND_PORT` 与 `BACKEND_PORT`，或 `BACKEND_PORT` 与 `VITE_API_URL`）按同一物理文件原始文本**合并成单一补丁**依次基于偏移更新并校验不重叠。
     - 同一变量键、同一 `rawToken` 或同一脚本赋值被双方服务共享、或同文件存在重复定义（同一 key 多次赋值无法证明生效项）、或无法证明被当前 `devCommand` 消费时：一律设 `writable: false` 并说明原因。
     - 无硬编码源文件的框架默认项目（如未配置 `port` 的标准 Vite / Next / Spring Boot 项目）**不创建也不写入源码文件**，保持既有 `'cli+env'` / `'env-only'` 运行时注入机制，确保用户项目 git 干净。

### 2.2 Docker Compose 逐文件定位与四态规则（落实 B2）

1. **增强 `electron/services/composeParser.js`**：
   - 在 `inspectComposeFile(composeFilePath, { overrideFile = '', projectEnv = process.env } = {})` 中分别解析 `base` 与 `overrideFile`（如果启用）：
     - 为每条端口映射记录 `sourceFile`（canonical `composeFilePath` 或 `overrideFilePath`）、`serviceName`、`syntax`（`'short' | 'long'`）、`rawYamlEntry`、`hostIp`、`container`、`protocol`、`envVar`、`hasDefault`、`defaultPort`、`isDynamic`、`unresolved`、`lineRange`；
     - 扩展变量复用检查：不只检查合并后 `ports` 中的 `envVar`，而是遍历 `base` 与 `overrideFile` 所有服务的 `ports`（含 `host_ip`、`published`、`target`）与 `environment`、`env_file`、`command` 对同一 `${VAR}` / `$VAR` 的引用。
2. **Compose 写回四态判定**：
   - **态 1 · `.env` 已定义且未被 `process.env` 遮蔽**：目标变量在 Compose `.env` 中明确存在单次赋值，且全文件无危险跨角色/跨字段复用 → 允许就地写回 `.env` 中该键的值。
   - **态 2 · Compose YAML 含字面端口或 `${VAR:-default}`（且未在 `.env` / `process.env` 遮蔽）**：
     - 对于 `${VAR:-8080}`：无危险复用且该服务在同一 target/角色下不存在 base+override 叠加多条不同 `published` 歧义 → 允许就地更新所在 `sourceFile` 中 `${VAR:-8080}` 的默认值部分为 `${VAR:-newPort}`；
     - 对于硬编码 `8080:80` / `127.0.0.1:8080:8080/tcp` / 长语法 `published: 8080`：该映射仅属于唯一应用角色、非动态端口（`"8080"` 保持 `isDynamic: true` 不支持）、非多 published 歧义 → 允许就地更新所在 `sourceFile` 中的宿主机发布端口段，保留缩进、引号、`hostIp`、`target`、协议与注释；同步将该侧 `composePortSupport` 标为 `'file'`。
   - **态 3 · 无默认值占位符（`${VAR}`）且 `.env` 与 `process.env` 均未定义**：保持既有 `'env'` 运行时覆盖，**绝不主动新建 `.env` 文件**，也不伪造磁盘恢复基线（`writable: false`）。
   - **态 4 · 被 `process.env` 遮蔽 / 危险复用 / 多 published 歧义**：标为不可文件写回（保留原因），不冒改磁盘文件。
3. **写盘前内存重解析校验**：
   - 将候选 Compose / `.env` 补丁在内存中应用到临时字符串（或内存读取回调），调用 `composeParser` 对完整 `base + override` 组合重新解析，验证修改后**只有目标角色对应的宿主机发布端口变为 `newPort`**，其他服务端口与未编辑侧映射完全不变；验证失败则中止并报错。

### 2.3 支持的本地文件格式与严格就地替换策略

所有本地修改均做**偏移级 / 语法边界精准字符串切片拼接**，绝不整文件 JSON/YAML 反序列化重写，完整保留缩进、引号、注释与原行尾风格（CRLF/LF）：

- **启动脚本变量**（`start*.sh` / `dev*.sh` / `run*.sh` 且非停止脚本）：匹配 `[export ]KEY="18080"` / `KEY='18080'` / `KEY=18080` / `KEY=${KEY:-18080}` 且确认为命令参数消费的单次赋值行，仅替换端口数字段；
- **启动脚本命令行字面量**：仅当脚本运行行中存在未引用变量的 `--server.port=N` / `--port N` / `-p N` 时替换其端口字面量；
- **`.env*` 文件**：精确更新已有单次定义的 `KEY=value` 行的端口数字段（保留 `export`、引号与行尾 `# comment`）；
- **Spring Boot**：`application*.properties` 替换 `server.port=N`；`application*.{yml,yaml}` 通过缩进状态机精确定位 `server:` 块下的 `port: N`（跳过注释与其他同名 nested 键如 `spring.mail.port`）；
- **前端构建配置**（`vite/nuxt/astro/webpack/vue.config.*`）：仅当 AST 级轻量词法/块扫描（跳过单/双/模板非对应域、行与块注释）确认 `server` / `devServer` / `preview` 块内存在显式数字字面量 `port: <number>` 时就地替换该数字；
- **Angular / `package.json`**：仅替换选中 script 中显式 `--port` / `-p` / `PORT=` 字面量，或 `angular.json` `architect.serve.options.port`；复合链式命令（`&&`/`||`/管道）中无法证明唯一消费者的参数拒写；
- **Python / Go / Rust**：仅替换匹配运行文件中的显式字面量 `port=N` / `":N"` / `port = N`。

### 2.4 进程内补偿写回事务与边界安全（落实 B3）

1. **串行锁与规范路径检查**：
   - 主进程内维护按 canonical 项目根路径（或目标文件 canonical 路径）串行化的写队列 `withProjectSyncLock(projectDir, fn)`，防止 Launcher 与 Portfolio 并发写冲突。
   - 每个待写文件写入前必须通过：
     - 存在且 `fs.lstatSync` 为常规文件（禁止 symlink 自身越界或 `realpathSync` 落在 `realpathSync(projectDir)` 外部；禁止硬链接 `nlink > 1` 避免修改容器外/仓库外共享副本）；
     - 文件大小 `<= 1024 * 1024`（1MB）且非二进制（无 `\0` 字节）；
     - 进程对其所在目录可写且原文件具备 `W_OK`；
     - 提交阶段再次校验 `lstatSync`（`dev` / `ino` 未变）与原文 SHA-256 未漂移，确认无并发外部改动。
2. **独占临时文件 + 权限与 EOL 保持**：
   - 根据每个物理文件汇聚全部补丁（先校验区间互不重叠），保留原文件 EOL（`\r\n` vs `\n`）与原 `stat.mode & 0o777`（如 `start-mac.sh` 的 `0o755`）。
   - 记录备份 `{ file, dev, ino, originalBuf, mode }`；向同目录独占打开临时文件（`fs.constants.O_WRONLY | O_CREAT | O_EXCL`，随机后缀 `.open-easy-sync.<pid>.<rand>.tmp`），写入完整字节后执行 `fs.chmodSync`（对齐原 `mode`）并 `fs.renameSync` 原子替换目标路径（`finally` 保证清理失败残留临时文件）。
   - 严格诚实边界：如实保留 OS 对权限位（POSIX `mode`）的保存，不宣称保留扩展属性/ACL，且事务定义为**进程内补偿事务**而非掉电崩溃 WAL。
3. **文件写 + Store 保存统一补偿点**：
   - 先执行全部磁盘文件写回（含主端口文件与代理同步文件）；
   - 再调用 Store 提交（`store.updateProject` / `store.updatePortfolioItem`，该调用内部将**非关键后置副作用如旧图标清理隔离**，不得因图标清理等辅助 IO 抛出失败而回滚核心持久化；仅 JSON 写入/验证失败才视为 Store 提交失败）；
   - **一旦磁盘写入或 Store 保存任一环节失败**：立即按备份用同样独占临时文件 + `renameSync` 逆序回滚全部已替换磁盘文件（还原原字节与原 `mode`）；若回滚过程本身再次发生 IO 异常，记录并返回 `rollbackFailedFiles`，**禁止掩盖失败**；
   - **无论提交成功、已回滚还是部分回滚**：统一在结束时调用 `invalidatePortCache(projectDir)` 与 `invalidateComposeCache()`，调用方随后重新探测最新端口与配置，绝不复用事务开始前的 `localDetected` / `inspected` 对象。

### 2.5 原始基线记录与用户手工漂移检测（`portWritebackOrigins`，落实 B4）

1. **数据结构**：
   ```js
   portWritebackOrigins: {
     frontend?: OriginEntry,
     backend?: OriginEntry
   }
   // OriginEntry:
   {
     originalPort: number,        // 首次从源文件改写前的初始端口
     originalToken: string,       // 首次改写前的原始文本片段
     lastWrittenPort: number,     // 本应用最近一次成功写入的端口
     lastWrittenHash: string,     // 本应用最近一次写入后整个目标文件的 SHA-256（或上下文切片校验）
     file: string,                // 规范相对路径
     kind: string,                // 定位类型
     key?: string,                // 配置键
     contextKey: string,          // 记录改写时对应的启动上下文（mode + devCommand/compose+override）
     proxyEntries?: [             // 本次伴随修改的前端代理节点记录（用于安全逆转）
       {
         file: string,
         kind: string,
         key?: string,
         originalPort: number,
         lastWrittenPort: number,
         lastWrittenHash: string,
         contextHash: string
       }
     ]
   }
   ```
2. **外部输入严格隔离（B4）**：
   - `projectPorts.js` 的 `trustedPortUpdates` **剥离所有来自渲染层 IPC 或导入 payload 的 `portWritebackOrigins`**；
   - `store.js` 新增内部可信通道（例如符号标记 / `internalTrustedUpdate` 或单独参数 `{ trustOrigins: true }`），**仅主进程回写事务可将 `portWritebackOrigins` 持久化并在 `authorityFields` 内镜像到关联 Portfolio**；外部编辑、批量导入或更换 `projectDir`/`linkedProjectId` 时按规则清理或重校验已失效的 origins。
3. **连续编辑、手工漂移与恢复默认语义**：
   - **首次改写**（`18080 -> 18081`）：写入 `originalPort: 18080`，`lastWrittenPort: 18081`，`lastWrittenHash` 为改后磁盘文件哈希；
   - **连续改写**（`18081 -> 18082`）：若当前目标文件仍匹配 `lastWrittenHash`（或目标定位处仍与 `lastWrittenPort` 一致），保留 `originalPort: 18080` 并更新 `lastWrittenPort: 18082` 与新 `lastWrittenHash`；
   - **用户手工编辑漂移检测**：若用户在外部将 `start-mac.sh` 改成了 `18090`（`fileHash !== origin.lastWrittenHash` 且当前文件值 `!== origin.lastWrittenPort`），或删除/迁走原文件，或项目切换了启动模式/`devCommand`/`overrideFile`（`contextKey` 不一致）：
     - 在用户点击「恢复默认」（或二次覆盖）时**绝不静默覆写用户手工改动**，也不在失败时销毁 `origin`；
     - 主进程返回结构化漂移响应：
       ```js
       {
         success: false,
         code: 'WRITEBACK_DRIFT',
         error: '检测到源文件已被手工修改或启动配置已切换...',
         drift: { role, file, originPort, lastWrittenPort, currentFilePort, reason }
       }
       ```
     - 支持用户明确选择两种后续操作（通过 `portSyncResolution` 参数显式传入）：
       - `'keep-manual'`：不改写磁盘文件，仅解除该角色 `origin` 跟踪并清空 `custom*Port`（保留用户手工 `18090` 生效）；
       - `'force-restore'`：用户确认后强制写回 `origin.originalPort` 并刷新 `origin`（清空跟踪）及可安全逆转的代理节点。
   - **展示基线 vs 运行口径分离**：
     - `projectPorts.js` 新增派生字段 `originFrontendPort` / `originBackendPort` 给 UI 展示「原始默认端口」，**绝不覆盖磁盘实测的 `detectedFrontendPort` / `detectedBackendPort` 与运行规划绑定**；恢复默认成功写回后重探测磁盘，自然恢复 `detectedBackendPort === 18080`。

---

## 3. 前后端联调代理自动同步（`syncBackendProxyReferences`，落实 B5）

仅当**后端宿主机访问端口**发生有效变更（`oldBackendPort !== newBackendPort`，两者均为 `1..65535` 合法端口；若项目只有非宿主机映射的纯容器内部变更则跳过）时执行：

1. **前端目录安全解析**：
   - 基于规范 `canonicalProjectRoot` 解析相对 `frontendDir`（`'.'` → `canonicalProjectRoot`，`'frontend'` → `path.join(canonicalProjectRoot, 'frontend')`），严格校验结果仍在 `canonicalProjectRoot` 内。
   - 同时检查前端目录下的常见配置与 `.env*`，若与后端共用根目录 `.env`，通过 B1 的**按文件聚合补丁机制**合并写回。
2. **语法上下文敏感的扫描（跳过注释）**：
   - **前端构建配置**（`vite.config.{js,ts,mjs,cjs}`, `nuxt.config.{js,ts,mjs,cjs}`, `next.config.{js,ts,mjs,cjs}`, `vue.config.{js,cjs}`, `webpack.config.{js,cjs}`, `craco.config.js`, `astro.config.{mjs,ts,js}`）：
     - 轻量状态机跳过 `//` 行注释与 `/* ... */` 块注释，仅定位代理/重写相关属性赋值（`target:`、`proxy:`、`destination:` 及其键值对象内 URL 字符串字面量），不扫普通业务字符串、示例字符串或数据库配置；
   - **Nginx 配置**（`nginx.conf`, `conf/nginx.conf`, `docker/nginx*.conf`, `deploy/nginx*.conf`）：
     - 仅解析处于 `location ... { ... }` 块中（且非 `#` 注释行）的 `proxy_pass <url>;` 指令；
   - **前端 `.env*`**（`.env`, `.env.local`, `.env.development`, `.env.development.local`）：
     - 只检查与前端强相关的明确 API/后端变量名：
       - 带明确前端公开前缀的 API/后端键：`^(?:VITE|NEXT_PUBLIC|NUXT_PUBLIC|REACT_APP|VUE_APP)_[A-Z0-9_]*(?:API|BACKEND|PROXY|TARGET|SERVER)[A-Z0-9_]*(?:URL|BASE|HOST|PORT)$`
       - 或明确语义键：`^(?:API_BASE_URL|API_URL|API_PROXY|API_TARGET|BACKEND_URL|BACKEND_BASE_URL|BACKEND_API_URL|BACKEND_PORT|API_PORT)$`
     - **严禁触碰**：`PORT`、`FRONTEND_PORT`、`SERVER_PORT`（后端自身键）、`MYSQL_PORT`、`POSTGRES_PORT`、`REDIS_PORT` 等任何通用或数据库键！
3. **URL 安全校验（`new URL`）**：
   - 对于 URL 值，调用标准 `new URL(str)` 验证：
     - 协议必须为 `http:` 或 `https:`；
     - 禁止包含 userinfo（`parsed.username === '' && parsed.password === ''`，彻底拦截 `http://localhost:8080@attacker.com/`）；
     - `parsed.hostname` 必须为真实环回主机：`localhost`、`127.0.0.1`、`[::1]`（不改远程域名、不改 Compose 容器内部服务名如 `http://api:8080`）；
     - 显式 `parsed.port === String(oldBackendPort)`；
   - 替换时精确替换原始字符串中 `:oldBackendPort` token，保持协议、主机名（包括 `[::1]`）和原有路径/查询字符串，保留注释、CRLF 与权限。
   - 对于纯端口型前端变量（如 `VITE_API_PORT=8080`），仅当去掉引号后的纯值严格等于 `String(oldBackendPort)` 时更新。
4. **恢复默认时的代理还原**：
   - 恢复默认时不盲目全文查找替代，优先逐条核验 `origin.proxyEntries` 中记录的节点哈希/当前端口是否仍等于 `lastWrittenPort`（或当前待恢复的生效旧端口）；只逆转仍与本应用上次写入一致的节点，发现外部手改则保留并记录在警告信息中。
5. **共享事务 & 诊断返回值**：
   - 代理同步产生的文件补丁纳入主进程同一批补偿写回队列，任意失败连同主端口文件与 Store 一起回滚；
   - 若因纯前端/Compose 内部网络无法证明宿主机代理归属而未改动，返回结构化 `proxySkippedReason` / `proxySyncedFiles`。

---

## 4. 统一能力模型、单服务防误导与全局门禁（落实 B6 / B7 / B8）

### 4.1 三态角色模型与单服务反劫持（落实 B7）

1. **`projectPorts.js` 输出规范三态 `rolePresence`**：
   - 根据当前运行模式与实测上下文（Local/Hybrid 依据 `localDetected`、`devCommand`、命令目录结构及可写入配置；Docker 依据 `composeInspected` 各应用服务及角色解析），为 `'frontend'` / `'backend'` 分别判定：
     - `'present'`：当前模式确定存在该角色（检测到端口、目录、明确脚本/配置或 Compose 服务）；
     - `'absent'`：当前模式已明确识别为另一单侧项目（如 `GuobeiLedger`：检测到 `backend: 18080` 且 `frontendDir === null && detectedFrontendPort === null && !isMultiService` → `{ frontend: 'absent', backend: 'present' }`）；
     - `'unknown'`：未识别出任何确定结构的纯未知/自定义项目（兼容用户手工输入 `frontendPort` 的传统项目及现有单测）。
   - 同时派生 `portRolesPresent: { frontend: boolean, backend: boolean }`（`'present'` 为 `true`；双方皆 `'unknown'` 时兼容保留 `{ frontend: true, backend: true }` 或按现有入口兼容，仅 `'absent'` 严格为 `false`）。
   - 识别出 `staleInvalidOverrides`：
     - 当 `rolePresence[role] === 'absent'` 且存储中仍保留 `custom<Role>Port`（例如 `GuobeiLedger` 的 `customFrontendPort: 3034`）时，记录 `staleInvalidOverrides[role] = storedCustomPort`。
2. **`portOverride.js` (`planLocalLaunch`) 修复劫持漏洞**：
   - 计算 `available` 与 `activeRoles` 时，**仅当 `rolePresence[role] !== 'absent'` 且确有启动依据时才纳入角色**：当 `rolePresence.frontend === 'absent'` 时，即使用户旧配置残留 `customFrontendPort: 3034`，也**严禁将 `'frontend'` 塞入 `activeRoles` 与 `bindings`**，彻底杜绝单后端项目被 `3034` 劫持 `entryPort`！
3. **`projectPorts.js` 投影口与入口统一**：
   - 当 `rolePresence.frontend === 'absent'` 时：
     - 投影输出 `frontendPort: null`（不再把陈旧 `customFrontendPort: 3034` 投影出来）；
     - 主入口 `entryPort` 与 `frontendUrl` 回退采用实际有效的后端入口（如 `http://localhost:18080`），不再因旧环回 `3034` 遮蔽真实端口；
     - 保留用户手工非环回或主动设定的非陈旧入口地址（`frontendUrlSource === 'user'`）。
4. **独立「一键清理无效覆盖」（不碰源文件）**：
   - IPC 支持提交 `{ clearStaleOverrides: ['frontend'] }`（纳入 `trustedPortUpdates` 白名单校验，仅作用于当前明确为 `'absent'` 的角色）：
     - 在同一次 Store 事务中清除 `customFrontendPort: null`（及对应无主 `frontendPort`）；
     - 若存储中 `frontendUrl` 为本机环回地址且端口等于该陈旧覆盖端口（且非 `.orb.local`），同时将 `frontendUrl` 自动修正为有效后端入口或置空重派生（不误清用户明确指定的 `frontendUrlSource === 'user'` 且端口不同的地址）。

### 4.2 统一能力模型与 Compose 不可变快照（落实 B6）

1. **统一覆盖能力标签**：
   - `localOverrideSupport[role]`：`'cli+env' | 'file-writeback' | 'env-only' | 'unsupported' | 'none'`；
   - `composePortSupport[role]`：`'env' | 'file' | 'fixed' | 'none'`；
   - `shared/portConflictPlanner.js`、`electron/services/portOverride.js`、`electron/services/projectPorts.js` 与 `src/utils/portConfiguration.js` 共享统一的 `isRoleOverridable` 规则：`'cli+env'`、`'env-only'`、`'file-writeback'`、Compose `'env'`、Compose `'file'` 均支持 UI 自定义与冲突弹窗换端口；文件写回成功后的最新端口**由缓存失效后的重探测得出**，而非写死硬推。
2. **Compose 不可变启动计划与实例级快照（B6）**：
   - `composeLaunchPorts` Key 改为 `${composePath}::${overrideFile || ''}`，Value 记录逐服务的实际绑定快照（例如 `{ services: { web: 8080, api: 18080 }, roles: { frontend: 8080, backend: 18080 }, composePath, overrideFile, capturedAt }`）；
   - `startProject` / `rebuildProjectStream` / `restartProject` / `startProjectService` / `resetProjectVolumes` 等 Compose 操作：
     - 在执行 Docker CLI **前**先构造并冻结不可变 `launchPlanSnap`（含当前 `composePlan` 各服务目标端口）；
     - 操作完成后以该冻结 `launchPlanSnap`（并尽可能以 `docker compose ps --format json` / 容器实际 published 端口校验，不可得时用对应 `serviceName` 的冻结映射）更新 `composeLaunchPorts`，**单服务重建绝不顺带改写其他服务快照明细，也绝不在异步操作完成后再去读取期间可能已被用户改掉的最新 Store 配置**！
   - `restartComposeOptions(project)` 与 `runtimePortFields`：
     - 对所有 Compose 支持模式为 `'env'` 或 `'file'` 的运行中项目，对比实例快照（缺失快照时尽量从 Docker 运行态实际 published 端口恢复，若仍未知则安全标为需重建）与当前期望绑定；存在任何服务端口差异即设 `forceRecreate: true` 且 `needsRestartForPorts: true`。

### 4.3 冲突重试模式透传与自动开浏览器门禁（落实 B7 / B8）

1. **冲突重试 `targetMode` 与目标身份核验（B7）**：
   - 前端 `LaunchFeedback.vue` -> `App.vue` 发起冲突换端口保存时，附加本次试跑模式 `portRetryContext: { targetMode, role, expectedPort }`；
   - 主进程在 `project:updateConfig` / `portfolio:update` 中接收 `portRetryContext` 时，按 `portRetryContext.targetMode` 校验当前写回目标是否存在、是否可写且当前目标与 `expectedPort` 一致；若用户临时试跑 Local 但已保存为 Docker 导致目标模式错位（且非通用同步覆盖）或目标不一致，返回明确错误拒绝错改磁盘。
2. **统一自动开浏览器门禁（B8）**：
   - 收口 `electron/main.js` 中三处自动开浏览器路径（`launchProject` 即时打开、`waitForDevProcessReady` 延迟 handoff 打开、Docker `pendingReady` 延迟打开）：
     - 统一绑定每次启动生成的不可伪造 `launchToken`、真实 `entryTarget`（实际入口 host+port）与快照参数；
     - 任何停止、取消、超时、新一次启动（`token` 变更）或运行期端口配置发生变动，均立即作废旧回调；
     - **本地 / Hybrid**：必须确认 `ready === true`，且当入口为可检验本机绑定时，必须通过**入口端口自身**健康探测且由 `devProcessManager.ownsListener(id, pids)` 归属当前进程树（防止只探活了后端或外部其它进程占用了前端端口却打开空白前端页）；
     - **Docker**：不再因 `healthUrl` 为空默认将 `ready` 设为 `true` 后就盲目 `shell.openExternal`；必须先通过容器发布检查（`composePublishesEndpoint` / 实际 published 端口一致）并探通目标入口后才放行打开；
     - **非环回自定义 URL**：无法证明本应用进程归属时仅记录就绪或提示用户手动点击「打开网页」，不自动弹出不可验证页面；用户主动点击打开按钮完全不受限制。

---

## 5. 前端界面适配与体验优化（Phase 2）

1. **`src/utils/portConfiguration.js`**：
   - 新增 `visiblePortRoles(item)`：若 `item.portRolesPresent` 存在则仅返回对应为 `true` 的角色列表（全部为 false 且无后端时回退保留兼容，单后端项目只展示后端行）；
   - `portDraftUpdates(item, draft)` 仅提交 `visiblePortRoles(item)` 涵盖字段，隐藏角色绝不随草稿提交污染 Store；
   - `resolvePortConflictTarget` / `portRetryOccupiedSet` / `suggestPortRetry` 支持 `'file-writeback'` 与 Compose `'file'`。
2. **`src/components/PortConfiguration.vue`**：
   - 使用 `visiblePortRoles(item)` 渲染端口行；
   - 展示默认基线优先读 `item.originFrontendPort ?? item.detectedFrontendPort`（显示原始默认），并展示清晰的同步对象徽标（例如 `同步更新 start-mac.sh (APP_PORT)`、`同步更新 docker-compose.yml` 或 `运行时参数注入`）；
   - 若同时存在有效前端与后端且启用代理同步，显示轻提示「修改后端端口将自动同步前端代理/环境变量」；
   - 若存在 `item.staleInvalidOverrides`（如 `GuobeiLedger` 上残留 `customFrontendPort: 3034`），顶部渲染醒目黄色警告卡片并提供「一键清理无效端口配置」按钮（提交 `{ clearStaleOverrides: Object.keys(staleInvalidOverrides) }`）；
   - 若提交返回 `code === 'WRITEBACK_DRIFT'`，内联展示漂移详情（原值 / 手工修改后当前值 / 文件名）与「保留手工修改」「恢复默认覆盖」两个动作按钮；
   - **严格失败处理**：显式判断 `res === false || res?.success === false`，失败时保留用户输入草稿不清空。
3. **`src/components/LaunchFeedback.vue` & `src/App.vue`**：
   - 冲突弹窗在 `target.overridable === true`（含文件可回写角色）时直接提供推荐避让端口与输入框、一键换端口保存并重试；向保存动作透传 `targetMode` 与目标身份；
   - `App.vue` 的 `saveProjectChanges` 与 `handleUpdatePortfolioItem` 解析主进程返回结果中的 `{ syncedFiles, proxySyncedFiles, proxySkippedReason, rollbackFailedFiles }`，统一在 `App.vue` 单点弹出清晰 Toast（保留失败透传 `{ success: false, ...res }` 给 `PortConfiguration.vue` 消费）。
4. **`src/components/ProjectDetailModal.vue` & `src/components/PortfolioDetailModal.vue`**：
   - 运行页入口行统一比较 `backendPort` 与实际主入口显示端口（`mainEntryPort`）：当主入口本身就是该后端端口（如纯后端 `GuobeiLedger` 展示 `http://localhost:18080`）时不再重复展示 `后端 :18080` 徽章；只有真正存在不同前端入口时才展示快捷后端复制徽章；
   - 严格保持 `tests/uiAndFeatures.test.js` 与 `tests/portfolio.test.js` 的所有静态规则和 primitive `watch` 约束。

---

## 6. 全量验证与发版收口标准

1. **后端新增测试（`tests/portFileSync.test.js`）**：
   - 启动脚本变量改写 + `0o755` 权限保留 + 原子替换；
   - `.env`、Compose `${VAR:-default}` 与硬编码端口（base 与 override）、`application.yml` / `.properties`、`vite.config.ts`、`package.json` 就地改写并保留缩进/注释/CRLF；
   - 无硬编码端口的默认 Vite/Spring Boot 项目不新建文件；
   - 共享 `.env` 双不同 key 合并补丁、同 key/共享变量/`process.env` 遮蔽/无默认 `${VAR}` 准确拒写；
   - `syncBackendProxyReferences` 覆盖 Vite/Nuxt/Next/Nginx `.env` 与 IPv6 `[::1]`，拒绝 userinfo 伪造、普通注释/字符串及 `MYSQL_PORT`/`PORT`/`SERVER_PORT` 误改；
   - 安全边界与事务回滚：越界 symlink、hardlink、并发哈希漂移拒写；Store 保存失败触发磁盘文件完整回滚；成功/回滚均失效缓存；
   - `portWritebackOrigins` 外部输入剥离、连续写入保留初始值、手工编辑触发 `WRITEBACK_DRIFT`、`keep-manual` 与 `force-restore`；
   - `GuobeiLedger` 等价临时 fixture + **真实 HTTP 子进程** 端到端闭环（`18080 -> 18085 -> 启动监听 18085 -> 恢复默认 -> 脚本回写 18080 -> 启动监听 18080`）；
   - `GuobeiLedger` 残留 `customFrontendPort: 3034` 屏蔽验证（不劫持 `entryPort`、`clearStaleOverrides` 清理而不改脚本）、跨 `targetMode` 冲突保护与自动开浏览器门禁测试；
   - `tests/ipcContract.test.js`、`tests/portManagement.test.js`、`tests/portfolio.test.js`、`tests/uiAndFeatures.test.js` 全部保持通过。
2. **只读真实环境复核**：
   - 仅只读调用 `inspectProjectPorts` 检测用户真实 `/Users/liyuteng/Documents/IT/zzLog/GuobeiLedger`（内存模拟旧配置 `customFrontendPort: 3034`），核对 `rolePresence`、`staleInvalidOverrides`、`portWriteback.backend` 与 `entryPort: 18080`，**严禁对用户外部目录执行任何写入或重启已运行服务**。
3. **发布交付（v2.2.0）**：
   - 经「老法师」只读验收签字放行（0 阻塞 Bug）后，合并至 `main`、更新版本至 `2.2.0` 与 `CHANGELOG.md`、全量跑通 `npm test`、打 `v2.2.0` tag 推送、运行 `npm run build:app` 重新部署 `/Applications/Open-Easy.app` 并核对安装版本与运行进程，归档全部临时 Agent 与 worktree。
