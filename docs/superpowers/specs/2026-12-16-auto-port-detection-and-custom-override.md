# 自动抓取识别前后端默认启动端口与自定义覆盖（防端口冲突）设计定稿

- **日期**：2026-12-16
- **状态**：已定稿（已吸收「程序员」只读审核的 8 项阻塞级与 4 项建议级修订）
- **基线**：`main` @ `e1ff92d`
- **目标版本**：v2.1.0

---

## 1. 背景与目标

当前 Open-Easy 的项目自动抓取与识别流程存在三个核心痛点：
1. **单端口识别局限**：全栈项目（如 `frontend/` + `backend/`、Docker Compose 多服务、Spring Boot + Vue/React）只能提取单一 `frontendPort`，缺少对后端默认端口以及主流框架配置 / `.env` 的解析。
2. **缺少跨项目端口重复预警与避让**：批量扫描或录入多个项目时，默认端口（如 `5173` / `3000` / `8080`）大量撞车，缺乏统一的静态端口规划与推荐避让。
3. **自定义端口未真正落地到启动链路**：仅改访问 URL 不会改变本地开发进程或 Compose 环境变量占位符的真实监听端口，且不同启动入口（普通启动、重建、重启、Watch、独立 Portfolio）未共享同一套端口覆盖计划。

**核心设计原则（结合审核定稿）**：
- **单一数据真相**：严格区分 `custom*Port`（用户显式覆盖）、`detected*Port`（自动识别基线）、`legacy` 兼容字段与 `observedPort`（运行期日志观测），派生值绝不回写污染优先级输入。
- **诚实声明覆盖能力**：只有可确认生效的覆盖路径才标记为已覆盖；复合脚本、硬编码 Compose 端口、未由当前命令启动的服务一律诚实展示状态，不伪造生效，也不误拦截启动。
- **全入口统一计划**：所有本地启动与 Compose 生命周期入口（start / rebuild / restart / watch / startService / resetVolumes / standalone Portfolio）共享同一套端口覆盖计划与绑定集合口径。

---

## 2. 数据模型与单一权威同步

### 2.1 持久化字段与派生投影（完全向后兼容）

| 层级 | 字段 | 类型 | 语义 |
| :--- | :--- | :--- | :--- |
| **持久化 · 用户覆盖** | `customFrontendPort` | `number \| null \| undefined` | 仅用户显式编辑写入；合法整数 `1..65535`，`null` 表示明确清除覆盖，`undefined` 表示未修改 |
| **持久化 · 用户覆盖** | `customBackendPort` | `number \| null \| undefined` | 同上，对应后端端口覆盖 |
| **持久化 · 识别快照** | `detectedFrontendPort` | `number \| null` | 自动识别出的默认前端端口（仅来自主进程可信探测，不信任渲染端随意传入） |
| **持久化 · 识别快照** | `detectedBackendPort` | `number \| null` | 自动识别出的默认后端端口 |
| **持久化 · 兼容字段** | `frontendPort` / `backendPort` | `number \| null` | 仅作向后兼容存储（如历史数据与无本地目录的手填 URL 反推端口，保留 `tests/portfolio.test.js:273-310` 契约） |
| **读时派生（不写回）** | `effectiveFrontendPort`（投影到 `frontendPort`） | `number \| null` | **`customFrontendPort ?? liveDetectedFrontendPort ?? storedLegacyFrontendPort ?? null`** |
| **读时派生（不写回）** | `effectiveBackendPort`（投影到 `backendPort`） | `number \| null` | **`customBackendPort ?? liveDetectedBackendPort ?? storedLegacyBackendPort ?? null`** |
| **读时派生（不写回）** | `observedPort` / `observedUrl` | `number \| null` / `string` | 运行时从 `devProcessManager` 日志观测到的实际端口/地址，**不覆盖**编辑表单中的配置端口 |
| **读时派生（不写回）** | `portSources` | `{ frontend?: string, backend?: string }` | 可读来源（如 `vite.config.ts`、`application.yml`、`docker-compose.yml (api)`、`.env (PORT)`、`Vite 默认`） |
| **读时派生（不写回）** | `portConfidence` | `{ frontend?: 'explicit' \| 'default' \| 'none', backend?: 'explicit' \| 'default' \| 'none' }` | 区分显式配置 vs 框架默认，低置信/未知留空 |
| **读时派生（不写回）** | `composePortSupport` | `{ frontend?: 'env' \| 'fixed' \| 'none', backend?: 'env' \| 'fixed' \| 'none' }` | Docker 模式下该侧端口是否支持环境变量覆盖 |
| **读时派生（不写回）** | `localOverrideSupport` | `{ frontend?: 'cli+env' \| 'env-only' \| 'unsupported' \| 'none', backend?: 'cli+env' \| 'env-only' \| 'unsupported' \| 'none' }` | 本地模式下该侧端口的覆盖能力 |
| **读时派生（不写回）** | `needsRestartForPorts` | `boolean` | 项目正在运行，且其启动时记录的 `launchPorts` 快照与当前最新配置端口不一致 |

### 2.2 清除覆盖（「恢复默认」）规则
- 设置 `customFrontendPort: 5174`：
  - 持久化 `customFrontendPort = 5174`、`frontendPort = 5174`；
  - 若当前 `frontendUrl` 为空或为本机地址（`localhost` / `127.0.0.1` / `[::1]`，非 `.orb.local`），保留协议与路径仅替换端口（如 `http://localhost:5174/admin`）。
- 清除 `customFrontendPort: null`（「恢复默认」）：
  - 持久化 `customFrontendPort = null`；
  - **同步重置**存储的兼容字段 `frontendPort = detectedFrontendPort ?? null`（杜绝清空覆盖后又读回旧覆盖值！）；
  - 若当前 `frontendUrl` 为本机地址且其端口等于清除前的旧自定义端口，同步更新为 `detectedFrontendPort` 对应端口（若无则置空），否则保留用户自定义的非本机/自定义路径 URL。
- `customBackendPort` 同理：清空时同步将兼容字段 `backendPort` 重置为 `detectedBackendPort ?? null`。
- **严格输入校验**（`store.js` 与 `main.js` 所有写入口）：
  - 仅接受 `1..65535` 整数或 `null`；缺字段（`undefined`）表示不修改；非法值（`0`、负数、`>65535`、非整数、非法字符串）返回 `{ success: false, error: '端口号必须为 1–65535 的整数' }` 并拒绝写入，批量导入遇到非法项同样拒绝或明确报错，前端保留表单与勾选状态。

### 2.3 Launcher ↔ Portfolio 单一权威记录与同步规则
1. **权威归属**：当 Portfolio 项存在有效 `linkedProjectId`（在 `store.getProjects()` 中存在）时，**Launcher 项目是唯一权威记录**。
2. **原子写转发**：
   - `store.updatePortfolioItem(id, updates)` 若命中有效 `linkedProjectId` 且更新含端口/目录/命令字段，在**同一次 `save()`** 内先更新权威 Launcher 项目，再将权威端口字段镜像回 Portfolio 项并返回权威投影；
   - `store.updateProject(id, updates)` 在**同一次 `save()`** 内将端口字段镜像同步到所有 `linkedProjectId === id` 的 Portfolio 项；
   - 读路径（`projects:list`、`portfolioList`）**绝不写回 store**，仅计算权威投影。
3. **严格身份匹配（防止同目录多 Compose 误合并）**：
   - `syncLauncherProjectsToPortfolio` 与 `portfolio:addToLauncher` 按 `linkedProjectId` → 精确 `composePath` → 精确 `appPath` →（仅当两者均无 `composePath` 或 `composePath` 相等时才按）`projectDir` 匹配，禁止将同目录下不同 `composePath` 的两个项目误合并。
4. **首次关联已有 Launcher**：若 `portfolio:addToLauncher` 命中已有 Launcher，保留 Launcher 现有权威端口配置；若 Launcher 未设置 `custom*Port` 而 Portfolio 已设置 `custom*Port`，则将 Portfolio 的自定义覆盖接管到 Launcher 并镜像同步。
5. **未关联 Portfolio 兼容**：保留 `tests/portfolio.test.js:273-310` 中未关联项通过 `frontendUrl` 反推 `frontendPort` 的行为（仅当未显式传入 `customFrontendPort` / `frontendPort` 时触发）。

---

## 3. 前后端默认端口自动识别引擎

### 3.1 Docker Compose 增强 (`electron/services/composeParser.js`)
1. **保留完整端口映射元数据**：
   - `normalizePortEntry(entry, envMap)` 返回：
     ```js
     {
       host: number | null,          // 解析出的宿主机端口；动态发布或未赋值无默认值变量时为 null
       container: number | null,     // 容器目标端口
       protocol: 'tcp' | 'udp',      // 默认 'tcp'
       hostIp: string,               // 如 '127.0.0.1' 或 ''
       raw: string,                  // 原始端口配置串
       envVar: string,               // 仅当 published 段是单一 ${VAR} / ${VAR:-default} 时记录变量名
       isDynamic: boolean,           // 仅写容器端口如 "8080" 时为 true（宿主机端口动态分配，不是固定 8080！）
       unresolved: boolean           // 存在 ${VAR} 且未赋值且无默认值时为 true
     }
     ```
   - **关键修正**：
     - 保留对单数字兼容检查（注意核对现有测试：单数字 `"8080"` 在 Docker Compose 中是随机宿主机端口映射，标记 `isDynamic: true, host: null, container: 8080`，不作为固定宿主机端口）；
     - 去掉会误伤非端口行的全文粗暴正则兜底（仅当 YAML 解析完全失败时才做受限兜底）；
     - 先记录 `envVar` 与 `raw`，再进行环境变量插值求值，避免无默认值的 `${FRONTEND_PORT}` 在解析时丢失变量名！
2. **支持 `overrideFile` 合并**：
   - `inspectComposeFile(composeFilePath, { overrideFile = '' } = {})`：
     - 缓存 key 包含 `composeFilePath + overrideFile` 及其 mtime 与 env signature；
     - 若传入有效的 `overrideFile`（存在且在同目录内），将 override 中的 `services` 端口与环境变量合并到对应服务上（Compose 对 `ports` 的叠加行为按服务精确记录）。
3. **服务级前后端角色判定（不按端口号猜测）**：
   - 先使用 `detectDatabaseService` + 中间件关键词（`mysql|postgres|mariadb|redis|mongo|memcached|rabbitmq|kafka|elasticsearch|adminer|phpmyadmin|minio|mailhog|pgadmin`）排除数据库/中间件服务；
   - 在剩余应用服务中，按服务名区分前端服务（`front|web|ui|client|portal|dashboard|nuxt|next|vite|vue|react|nginx`）与后端服务（`backend|server|api|service|gateway|springboot|java|python|fastapi|django|flask|go|rust|nest|express|koa|rpc|graphql`）；
   - 若某服务同时匹配或为单一未知应用服务：
     - 若存在明确前端服务，取其首个固定宿主机映射作为 `frontendPort`（记录 `frontendServiceName`）；
     - 若存在明确后端服务，取其首个固定宿主机映射作为 `backendPort`（记录 `backendServiceName`）；
     - 若只有纯后端服务（如 `api: 8080:8080` + `postgres: 5432:5432`），`frontendPort` 为 `null`（不伪造前端），`backendPort` 为 `8080`，`defaultUrl` 回退为 `http://localhost:8080` 以兼容旧打开浏览器逻辑；
     - 保留非存在文件兜底返回值（维持 `tests/orbManager.test.js:98-102` 兼容）。
4. **安全变量覆盖资格校验**：
   - 计算 `composePortEnvVars` 与 `composePortSupport`：
     - 仅当目标角色服务的首个映射存在 `envVar` 且该变量**未同时被另一个不同角色服务或容器 `target` 端口复用**时，标记为 `support: 'env'` 并记录 `composePortEnvVars[role] = envVar`；
     - 若端口映射为硬编码数字或变量跨角色/目标端口耦合，标记为 `support: 'fixed'`，不声称可安全覆盖。

### 3.2 本地代码与配置文件前后端探测 (`electron/services/portDetector.js`)
独立于 `projectDetector.js` 的早退分支，专门负责双侧端口识别，并带轻量 mtime/TTL 缓存（限制单目录最多扫描 30 个 1 级子目录、单文件最大读取 64KB、拒绝解析指向扫描根外的符号链接）：

1. **目录角色识别**：
   - 检查根目录 + 前端常见子目录（`frontend`, `web`, `client`, `ui`, `admin`, `portal`, `app`, `apps/web`, `packages/web`）+ 后端常见子目录（`backend`, `server`, `api`, `service`, `services`, `core`, `apps/api`, `packages/api`）+ 其余 1 级普通子目录。
   - 同时输出 `frontend` 与 `backend` 两侧结构：
     ```js
     {
       detectedFrontendPort: number | null,
       detectedBackendPort: number | null,
       portSources: { frontend?: string, backend?: string },
       portConfidence: { frontend: 'explicit' | 'default' | 'none', backend: 'explicit' | 'default' | 'none' },
       portEnvKeys: { frontend?: string, backend?: string },
       frontendDir: string,
       backendDir: string
     }
     ```
2. **提取优先级（从高到低）**：
   - **P1 显式命令/脚本参数**（confidence: `explicit`）：`package.json` 主启动 script 中的 `--port`/`-p`/`PORT=`；根目录启动脚本（`一键启动.sh`, `start.sh`, `dev.sh`, `run.sh`, `dev-start.sh`）中的显式端口参数与环境变量赋值。
   - **P2 框架配置文件**（confidence: `explicit`）：
     - Vite (`vite.config.{js,ts,mjs,cjs}`)：`server.port`（支持字面量及 `env.VITE_PORT || 5173`）
     - Nuxt (`nuxt.config.{js,ts,mjs}`)：`devServer.port`
     - Astro (`astro.config.{js,ts,mjs}`)：`server.port`
     - Angular (`angular.json`)：`serve.options.port`
     - Spring Boot (`src/main/resources/application.{yml,yaml,properties}`，仅当无主配置或明确激活配置时再参考 `application-dev.*` / `application-local.*` 并标明来源)：解析 `server.port`（支持 `${SERVER_PORT:8080}` 提取变量名 `SERVER_PORT` 与默认值）
     - Python 入口文件（`app.py`, `main.py`, `server.py`）：解析 `uvicorn.run(..., port=N)` / `app.run(..., port=N)`
     - Go / Rust 配置文件（`Rocket.toml`、`config.{yaml,yml}` 中的 `port:`）
   - **P3 `.env` 文件**（confidence: `explicit`，`.env.local` > `.env.development` > `.env`，优先子目录再回退根目录）：
     - 前端专用键：`FRONTEND_PORT`, `WEB_PORT`, `CLIENT_PORT`, `VITE_PORT`, `NUXT_PORT`, `NEXT_PORT`, `DEV_PORT`（纯前端目录再认 `PORT`）
     - 后端专用键：`BACKEND_PORT`, `SERVER_PORT`, `API_PORT`, `APP_PORT`, `SPRING_PORT`（纯后端目录再认 `PORT`）
     - 记录命中的 `portEnvKeys` 供精准注入。
   - **P4 框架默认兜底**（confidence: `default`）：
     - 前端：Vite/Vue(Vite)/React(Vite) `5173`、Next/Nuxt/CRA `3000`、Astro `4321`、Angular `4200`、Vue CLI `8080`
     - 后端：Spring Boot（检测到 `spring-boot` 依赖才默认 `8080`，避免普通 Java 库误报）、Django/FastAPI/Uvicorn `8000`、Flask `5000`、NestJS/Express/Fastify/Koa `3000`；纯 `go.mod` / `Cargo.toml` 无显式监听配置时默认置信度标为 `default`（不强行阻断预检）。
   - **独立后端不塞回 `frontendPort`**：如纯 Spring Boot / FastAPI 项目，`detectedFrontendPort = null`, `detectedBackendPort = 8080`；`defaultUrl` 可回退至 `http://localhost:8080` 以便探活与访问，但端口角色清晰归属为后端。

---

## 4. 统一启动计划与自定义端口覆盖 (`electron/services/portOverride.js`)

### 4.1 按模式的预期绑定集合 (`getEffectiveBindings`)
在 `shared/portConflictPlanner.js` 中定义，主进程（`main.js`、`portDiagnostics.js`）与前端（`App.vue`、弹窗）共用同一口径：
- **`local` 模式**：仅包含本次 `devCommand` 实际负责的角色端口（如前端命令只含前端绑定；后端命令只含后端绑定；全栈复合启动脚本含双侧），**不含**未启动的 Compose 数据库端口；
- **`hybrid` 模式**：包含本地 `devCommand` 实际绑定 + Compose 中间件发布端口；
- **`docker` / `docker-watch` 模式**：包含有效 Compose 发布端口（若某角色支持 `env` 覆盖且设置了 `custom*Port`，用新端口**替换**该服务的旧映射端口，绝不把旧端口与新端口同时计入 `hostPorts`！）。

### 4.2 本地开发模式端口注入 (`planLocalLaunch`)
1. **判定当前命令实际启动的角色 (`activeRoles`)**：
   - 若命令含 `cd <subDir> && <cmd>`，根据 `<subDir>` 匹配 `frontendDir` / `backendDir` 判定角色；
   - 否则结合命令本身特征（`vite`/`next`/`nuxt`/`astro`/`ng`/`http.server` → `frontend`；`uvicorn`/`flask`/`manage.py`/`mvn`/`gradle`/`java`/`go run`/`cargo run` → `backend`；shell 脚本或 `concurrently` → 根据已识别目录决定 `['frontend', 'backend']` 且 `overrideSupport = 'env-only'`）。
   - **关键防误拦**：对于 `frontend/` + `backend/` 项目，若 `devCommand` 仅是 `cd frontend && npm run dev`，则 `activeRoles = ['frontend']`——启动预检**绝不**因未启动的 `backend` 端口被占而拦截前端！
2. **精准环境变量注入（传入 `devProcessManager.start({ env })`）**：
   - `waitForDevProcessReady` 新增接收并透传 `env` 到 `devProcessManager.start({ id, cwd, command, env, ... })`；
   - 仅针对 `activeRoles` 中设置了 `custom*Port` 的角色注入环境变量：
     - `frontend`：`FRONTEND_PORT`, `VITE_PORT`, `WEB_PORT` 及 `portEnvKeys.frontend`；仅当 `activeRoles` 不含 `backend`（无 `PORT` 键冲突）时注入 `PORT`；
     - `backend`：`BACKEND_PORT`, `SERVER_PORT`, `API_PORT` 及 `portEnvKeys.backend`；仅当 `activeRoles` 不含 `frontend` 时注入 `PORT`。
3. **安全单命令 CLI 适配器（仅对可确认的单命令）**：
   - 先安全拆分可选的 `cd <subDir> && ` 前缀（其余复合命令含 `&&` / `;` / `|` / `concurrently` / `npm-run-all` 一律不改命令，只走 env 并返回 `overrideSupport: 'env-only'`）：
   - **前端适配器**（仅消费 `customFrontendPort`）：
     - `vite`：替换已有 `--port N`/`--port=N`/`-p N`/`-p=N` 或追加 `--port F --strictPort`（锁定端口，防止 Vite 偷偷飘端口导致覆盖假成功！）
     - `next dev`：替换或追加 `-p F`
     - `nuxt dev` / `astro dev` / `ng serve` / `vue-cli-service serve`：替换或追加 `--port F`
     - `python3 -m http.server [oldPort] ...`：替换或插入端口参数 `F`（保留原 `--bind` 与 `--directory`）
     - 包管理器脚本（`npm run <s >` / `pnpm <s >` / `yarn <s >` / `bun <s >`）：读取对应目录 `package.json` 的 `scripts[s]`，仅当 script body 是单一受支持前端 CLI（不含复合操作符）时，正确处理已有 `--` 分隔符与原有 `--port`/`-p` 参数：
       - 若 script body 本身已硬编码 `--port` / `-p` 且无法通过追加覆盖，或直接通过 `npm run s -- --port F` 可覆盖（Vite/Next/Nuxt/Astro 均支持后置 flag 覆盖前置 flag），正确处理避免重复 `--`！
   - **后端适配器**（仅消费 `customBackendPort`，绝不串用 `customFrontendPort`）：
     - `uvicorn ...`：替换或追加 `--port B`
     - `flask run ...`：替换或追加 `--port B`
     - `python3 manage.py runserver [host:port|port]`：替换端口并**保留原有 bind host**（如原本是 `0.0.0.0:8000` 改为 `0.0.0.0:B`；原本无参数则改为 `B`）
     - `mvn spring-boot:run` / `./mvnw spring-boot:run` / `gradle bootRun` / `java -jar ...`：注入 `SERVER_PORT=B`（Spring Boot 原生识别，返回 `overrideSupport: 'env-only'` 或 `'cli+env'`）。
4. **绑定预检、健康检查、浏览器入口与运行快照分离**：
   - `preflightLocalPort` 逐一检查 `plan.bindings` 中每个实际绑定（带 `role` 与 `port`），冲突时返回 `{ port, role, ... }`；
   - `devProcessManager` 在启动 entry 上记录 `launchPorts: { frontendPort, backendPort }` 快照：
     - `projects:list` / `portfolioList` 据此计算 `needsRestartForPorts`（运行中且快照与最新配置不一致）；
     - 再次触发 `launchProject` 时，若已有自有进程在跑且 `launchPorts` 与当前最新配置一致才走 `owned` 短路；若配置端口已变化，不假报覆盖成功，提示需重启生效（或在重启操作中用新计划重启）；
   - 健康检查目标与浏览器入口独立选择：
     - 若用户显式配置了 `healthCheckUrl`，保留其路径/协议；若其为 localhost 且与自定义覆盖端口冲突，UI 提示；
     - 浏览器打开地址：优先用户非本机/`.orb.local` 地址，否则取前端生效端口 URL（纯后端项目取后端生效端口 URL）。

### 4.3 Compose 全入口统一计划 (`buildComposeLaunchPlan`)
- `orbManager.js` 的 `runBin(cmd, args, options)` 合并 `options.env` 到 `{ ...EXEC_ENV, ...(options.env || {}) }`，绝不丢失 `PATH`。
- 抽离统一的 `buildComposeLaunchPlan(project, inspected)` 生成 `{ composePath, overrideFile, env, effectivePorts, portSupport }`，接入**所有**容器生命周期入口：
  1. `startProject(composePath, { overrideFile, extraEnv })`（Launcher 与 standalone Portfolio 均透传 `overrideFile` 与 `extraEnv`！）
  2. `rebuildProjectStream` / `rebuildProject`
  3. `restartProject`：若存在激活的 Compose 端口环境变量覆盖，改用 `docker compose ... up -d --force-recreate`（而非仅 `compose restart`，确保宿主机新端口映射真正生效！）
  4. `startService` / `restartService` / `resetProjectVolumes`
  5. `docker-watch` spawn（将 `plan.env` 合并入子进程 env）
- Hybrid 模式仅拉起中间件容器（`startMiddlewareServices`），应用端口覆盖由本地 `planLocalLaunch` 负责，边界清晰。

---

## 5. 跨项目端口规划与一键推荐 (`shared/portConflictPlanner.js`)

供主进程和 Vue 前端共用：
1. `getEffectiveBindings(item)`：按当前模式计算预期端口绑定数组 `[{ port, role, source, overridable }]`（替换被覆盖的旧映射，不叠加旧端口）。
2. `collectOccupiedPorts(projects, portfolioItems, { excludeIds, excludeKeys } = {})`：
   - 以 Launcher 为权威，按 `linkedProjectId` / `composePath` / `projectDir` 去重合并，产出 `Map<number, Array<{ id, name, role }>>`。
3. `detectConfiguredPortConflicts(target, occupiedMap)`：
   - 返回 `{ frontendConflicts, backendConflicts, samePortConflict, hasConflict }`。
4. `suggestAvailablePort(preferredPort, occupiedPortsSet, { min = 1024, max = 65535 } = {})`：
   - 顺延避开 `occupiedPortsSet` 与常见中间件保留端口（`3306, 5432, 6379, 27017, 5672, 9200, 9300, 11211`）；若全范围耗尽返回 `null`。
5. `autoResolveBatchPortConflicts(candidates, existingOccupiedMap)`：
   - 先预留本批中所有**未改动/不可覆盖的固定端口**以及目标的另一侧端口；
   - 仅对可覆盖项顺延分配空闲端口；固定端口冲突保留告警不假改；无可用端口时返回 `{ resolvedCount, unresolvedIds }`。
   - UI 文案诚实标注为 **「推荐未配置端口」** / **「一键避让重复端口」**（静态规划层避让，启动前仍会做实时本机监听检查）。

---

## 6. 主进程归一化与前端 UI 改造

### 6.1 主进程入口全覆盖 (`electron/main.js`、`store.js`、`portfolioScanner.js`)
- 所有导入与重绑定入口统一在主进程补全可信的自动识别端口元数据（前端只传用户输入/选择，不信任渲染端伪造 `portEnvKeys`）：
  - `portfolio:scanDirectory`、`portfolio:inspectDirectory`、`portfolio:pickDirectory`
  - `portfolio:add`、`portfolio:addBatch`、`portfolio:addToLauncher`
  - `projects:importPath`、`projects:import`、`project:relocate`
  - `project:updateConfig`、`portfolio:update`（带合法端口校验与权威双向镜像同步）
- `ports:listAll` 与 `portDiagnostics.js`：统一消费 `getEffectiveBindings` / `effective hostPorts`，不再把被覆盖的旧端口从 `parsedServices` 塞回归属表。

### 6.2 前端 UI 落点（保留既有契约与测试守卫）
1. **`AddPortfolioModal.vue`（TAB 2 批量扫描）**：
   - 每个 `service` 候选项展示紧凑的前端 / 后端端口输入框（自动回填识别端口，tooltip 显示来源）；
   - 冲突高亮琥珀色并显示冲突项目名；存在可避让冲突时顶部展示 **「一键避让重复端口」** 按钮；
   - 严格检查 `res?.success !== false`，失败时弹错误提示并保留勾选与已填端口，不误关弹窗；
   - 已关联启动台的候选项以 Launcher 权威配置展示。
2. **`ProjectDetailModal.vue`**：
   - **设置 Tab**：新增紧凑「端口配置」卡片（前端端口 / 后端端口输入框 + 识别默认提示与来源 + 冲突告警与「推荐未配置端口」+ 「恢复默认」+ 运行中修改端口后的「重启后生效」提示 + Docker 固定端口提示）；
   - **运行 Tab**：若有 `backendPort` 且不同于 `frontendPort`，在访问地址条旁以轻量 badge 展示后端端口（点击复制）；纯后端无前端端口时不伪造 `localhost:3000`；
   - **严格遵守既有守卫**：保持 2 Tab / 2 Mode，不引入 `docker-watch` / `混合开发` 字面量，保留 `watch` 原始 getter 写法。
3. **`PortfolioDetailModal.vue`**：
   - **配置 Tab**：在所有 `kind === 'service'` 项（**包括已关联启动台的项**，不限于 `!item.linkedProjectId`）展示前后端端口编辑、冲突提示、推荐未配置端口与恢复默认；重选目录后自动回填最新识别端口；防止轮询刷新覆盖正在输入的草稿。
4. **`ProjectListItem.vue` / `PortfolioListItem.vue` / `PortManagerView.vue` / `App.vue`**：
   - 列表项在双端口时简洁显示 `:前端 / :后端`；
   - `App.vue` 在保存任一侧配置后同时刷新 Launcher 与 Portfolio 投影并校验返回错误；将 `backendPort` / 生效绑定纳入运行时冲突轮询，并把跨项目列表传给各弹窗。

---

## 7. 分阶段实施与验收计划

### Phase 1：核心识别、规划、覆盖引擎 + Store/IPC/主进程 + 行为单测
- 新增：`shared/portConflictPlanner.js`、`electron/services/portDetector.js`、`electron/services/portOverride.js`
- 改造：`electron/services/composeParser.js`、`electron/services/projectDetector.js`、`electron/services/portfolioScanner.js`、`electron/services/orbManager.js`、`electron/services/portDiagnostics.js`、`electron/services/store.js`、`electron/main.js`
- 测试：新增 `tests/portManagement.test.js`，覆盖：
  - 全栈项目（`frontend/` Vite + `backend/` Spring Boot / FastAPI / Express / Go）、单后端项目、`.env` / `vite.config.ts` / `application.yml` 解析；
  - Compose 变量占位符 / 硬编码 / 动态端口 / `overrideFile` / 角色识别与变量冲突校验；
  - 本地覆盖 `buildLocalPortOverrides`（含已有 flag、npm `--` 分隔符、Django 保留 host、Vite `--strictPort`、复合命令退化为 `env-only`、不串角色）+ **至少 1 条真实子进程启动监听验证自定义端口生效的端到端测试**；
  - Compose 启动计划覆盖 start / rebuild / restart(`up -d --force-recreate`) / watch；
  - Store 单一权威同步、清除覆盖不回退旧覆盖值、非法端口拒绝、保留 `portfolio.test.js` URL 推断契约；
  - 跨项目冲突规划、旧覆盖端口不再归属、批量一键避让（含固定端口跳过与耗尽返回）。
- 阶段验收门槛：`npm test` 全部通过（含原有 119 项 + 新增全部单测）。

### Phase 2：前端 UI 改造 + 全链路验证 + 构建检查
- 改造：`src/App.vue`、`src/components/AddPortfolioModal.vue`、`src/components/ProjectDetailModal.vue`、`src/components/PortfolioDetailModal.vue`、`src/components/ProjectListItem.vue`、`src/components/PortfolioListItem.vue`、`src/components/PortManagerView.vue`
- 补充前端守卫与交互测试（包含 `AddPortfolioModal` 失败保留态、双端端口编辑与刷新、`uiAndFeatures.test.js` & `ipcContract.test.js` 零回归）。
- 阶段验收门槛：`npm test` 与 `npm run build:vue` 100% 通过。
