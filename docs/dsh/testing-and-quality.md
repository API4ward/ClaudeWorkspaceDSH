# DSH 测试与质量规则

本文浓缩 DSH 的测试策略、开发命令、防御性规则（review 强制）、扩展 cookbook 要点、文档规则，以及如何跟踪上游破坏性变更。in-tree 规则在 DSH checkout 内由 gate 机械强制；out-of-tree 插件没有这些 gate，但同样的规则决定插件能否在宿主里正确加载和运行。

## 1. 测试层级

| 层级 | 命令 | 要点 |
|---|---|---|
| Unit | `pnpm run test` | vitest，跑包/示例 `tests/**` 和 `scripts/**/*.spec.ts`；测试与代码同区。**每个 registry 都要有 HMR 安全测试**（dispose 贡献的 fiber，断言清理干净）。优先边界、错误路径、事件顺序、并发竞态；契约回归写成永久测试。 |
| Coverage gate | `pnpm run test:coverage` | `packages/*/*/src` **逐文件 100%**。未覆盖行常是该删的死代码。行覆盖是必要非充分条件。 |
| Real-API e2e | `pnpm run test:e2e` | 有 key 才跑，打真实模型；无 key 自动 skip。 |
| Owner-local expected | `pnpm run test:expected` | 无 key 的组装 CLI/进程期望输出，驱动文件 `*.expected.e2e.ts`，期望在 `tests/expected/`。 |
| Benchmarks | `pnpm run test:bench` | `benchmarks/` 下按用户路径组织，纯 Node 运行（不用 TSX）；包内 `.perf.ts` 只作诊断。 |
| Snapshot | `pnpm run test:snapshot`（`:record` / `:refresh`） | 录制会话回放：最高代 parent 提供用户输入与模型回放并作为期望持久结果。文件名 `session[.vN].jsonl`、子角色 `session.<ordinal>[.vN].jsonl`；`snapshot.yml` 声明 profile 等。模型转录变了用 record，回放输入仍有效用 refresh；**每个 diff 都要审**。 |
| Web 浏览器快照 | `pnpm run test:web` | Chromium 比对 `snapshots/web/` 和 `apps/web/tests/expected/`；CI 只读 replay。 |

### 何时必须加 snapshot

每个非平凡的**模型可见、协议可见或人可见**变更，都要在同一 PR 中新增/更新无 key 的录制会话场景（headless → `snapshots/session/`，SDK → `snapshots/sdk/`，ACP → `snapshots/acp/`，Web → `snapshots/web/`）；单元、e2e、mock 证据都不能替代组装后的转录。agent-loop / session 生命周期 / `SessionEventMap` 变更要同时更新 TS 与 Python SDK 投影。新能力 seam 在计划阶段就要列出需要的所有测试层级。

### 核心测试原则

- **with-key 不吝啬**：只有真实模型跑过才证明 agent 能用。覆盖写文件、多轮、工具调用、中途取消。最高价值的是**冒烟测试**：启动一个发布的 `dsh` profile，发一个 prompt，检查世界状态。profile 级集成测试在 `apps/cli/tests/profiles/`，包特定组合留在包测试里。
- **优先真实实现而非 mock**：只 mock 昂贵/不确定的边界（LLM adapter、网络、时钟），下游全真实。范例：`makeBridgeHarness()` 只 mock `MockAdapter`，保留真实工具注册表、管道和 JSONL 持久化。
- **验证世界而非自我报告**：e2e 断言要外部重跑命令或重读文件；断言未触碰的文件字节相同。测试自己创建资源，在 `afterEach` 中释放（失败/重试/超时也要）。共享 fixture 放普通 `tests/harness.ts`，**绝不 import 另一个 `*.e2e.ts`**（会重复注册 describe 并重复调真实 API）。
- **测真实入口路径**：
  - 产品可见插件必须有**非单元的真实组合测试**：通过 Loader 启动仅测试用的 `cordis.yml`，只 mock 外部服务，断言模型可见的请求/日志、持久状态或用户可见输出。手写 `ctx.plugin(...)` 不够。opt-in 不进发布默认值。
  - 没有 `inject` 的插件（bundle/组合插件）：Loader 冒烟在 default export 替换了命名导出时依然绿，需显式 `expect('default' in mod).toBe(false)` 加 `unwrapExports` 往返断言，并**亲手引入回归看它变红再还原**。
  - "真实入口"指发布产物：`bin` 在纯 `node` 下跑构建后的 `lib/bin.js`，暴露 tsx 掩盖的问题；断言真正缺失配置时以非零退出。
- **测试解析只走源码面**：vitest 用 vite-tsconfig-paths 指向 `tsconfig.base.json`，裸 workspace 导入解析到 `src`，绝不经 `exports` 到 `lib/`（陈旧产物会加载第二份模块单例）。
- **子进程启动**：有构建的测试通道里，profile/Cordis 配置子进程从 `lib/` 经共享双模式 launcher 启动，**不要手写 `--import tsx`**；不加载 Cordis 的协议/OS fixture 直接用 Node 跑可擦除 `.ts`。
- **并发与资源**：多 worker 并行，只有进程隔离；端口、可预测路径、外部命名空间不隔离。每个获取的资源都要在 teardown 中归还。只在单独运行时通过的 spec 是测试缺陷。

来源：[testing.md](../../DSH/docs/testing.md)、[postmortem/0001](../../DSH/docs/postmortem/0001-acp-default-export-drops-inject.md)

## 2. 开发命令（in-tree）

前置：Node ≥24.9（启用 TS type stripping）、Corepack pnpm（仓库钉 `pnpm@11.28.5`）、Git ≥2.26；可选 `DEEPSEEK_API_KEY`（`.env` 或环境变量，绝不提交）。

| 场景 | 命令 |
|---|---|
| 首次安装（并装 lefthook） | `pnpm install`；钩子缺失时 `node scripts/install-lefthook.mjs` |
| 迭代包源码、需要可运行产物 | `pnpm run build:artifacts`（`dev:web`/`dev:desktop` 会先跑它） |
| 类型检查测试/脚本 | 最新 `build:artifacts` 之后 `pnpm run build:check` |
| 宣告 TS 工作完成前 | `build:check`（在最新 artifacts 后）或 `pnpm run build` |
| 完整验证（同 CI） | `pnpm run build` |
| 只做类型检查 | `pnpm run typecheck`（pre-push 钩子也跑它） |
| lint / 文档代码块 | `pnpm run lint`、`pnpm run doc-typecheck` |
| 文档同步 | `pnpm run doc-sync` |
| 包形态/发布检查 | `pnpm run constraints`、`pnpm run hygiene`（含 publint、NodeNext 声明校验，需先 build） |
| 全量本地 gate（可选） | `pnpm run check:all` |
| Web | `pnpm run start:web`（用已构建产物）/ `pnpm run dev:web`（构建+服务+源码变更重建 client bundle；`--skip-build`、`--no-serve`，其余参数交给 `dsh web`，如 `--no-open --port 3081`） |
| Desktop | `pnpm run start:desktop` / `pnpm run dev:desktop` |
| headless 演示 | `pnpm dsh --profile headless "summarize this workspace"` |

- Host/Client 是两个隔离的 TS aggregate（双方对 Cordis `Context` 做同名声明合并会冲突）；新包只注册在一个 aggregate；`tsconfig.base.json` 永不加 `include`/`files`。
- `build:check` 不会发现或重建陈旧的 `build:artifacts` 产物；包源码改了先重跑 `build:artifacts`。
- 本地并发上限：`DSH_GATE_CONCURRENCY`、`DSH_GATE_FAIL_FAST=1` 等环境变量可调。
- 钩子：pre-commit（暂存文件 oxlint、空白、翻译配对、vendor manifest）、pre-push（typecheck）；钩子不跑测试/快照/build，贡献者自行跑与改动相关的检查。
- TODO 标记：`FIXME`（阻塞发布）> `TODO`（尽快）> `XXX`（某天）。

来源：[development.md](../../DSH/docs/development.md)

## 3. 防御性规则清单（review 强制）

五个习惯：正确性显式化；单一事实来源；通过注册的 seam 扩展；变更面 = 评审面；要求证据。

### 通用（general）

- [ ] 正交结果独立报告（`timedOut`、`signal`、`exitCode` 各自可读，不嵌在别的分支里）。
- [ ] 公共契约两侧都守：把多种失败形式归一后再从公共 API 返回（如 `LlmRuntime.stream()` 只以终止 finish chunk 暴露模型请求失败）。
- [ ] 异步状态 ≠ 同步状态：`agent.followup()` 没有逐条完成结果；不要把 `agent/status`/`whenIdle()` 当成某条 follow-up 的结果；处理"无可等待"分支，避免永久挂起。
- [ ] 时序不承载正确性：不用 `queueMicrotask`/`setTimeout(0)`/effect 排序保证正确，写明调用点或状态机。
- [ ] 可选输入两种行为都写进契约；`?.` 堆叠是坏味道。
- [ ] 一个值表达一个事实：unknown / empty / absent 用判别联合区分（`{kind:'unknown'}|{kind:'empty'}|{kind:'value'}`）。
- [ ] 不新增全局 `active`/`current` 单例。
- [ ] 共享状态挂在有生命周期的 service/实例上；禁用模块级缓存、全局 `WeakMap`、`Symbol.for`/`globalThis`/`window.__X__`。
- [ ] **插件不读 Cordis 根上下文**（`ctx[Context.root]`、`Symbol.for('cordis.root')`）：服务用 `inject`，全局监听用 `{ global: true }`（`verify-cordis-root` 拒绝）。
- [ ] 业务能力自成一包，经 registry / `slots.inject` / waterfall / 事件订阅接入；中心层不写业务分支表。
- [ ] 热路径变更附性能证据（运行时间、峰值内存、稳态内存，同环境同输入前后对比）。
- [ ] 迁移保持行为（错误码、诊断、数据流顺序、UI 时序逐项相等）；优先移动而非重写；迁移中发现的缺陷单独修。
- [ ] dispose 要达到静止：kill/abort 后 await 子进程退出；完成/最终持久化所需资源保留到消费者结算。
- [ ] 分发器内吞掉并报告每个 listener 的异常，不拒绝 dispatch promise、不饿死后续 listener。
- [ ] 子进程用清洗过的 env（去掉 `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*`）；临时文件放 0700 私有目录、随机名、`'wx'` + `0o600`。
- [ ] 可能是链接的路径用 `lstatSync().isSymbolicLink()` + `unlinkSync` 删除，递归 `rmSync` 只用于已知真实目录。

### 包表面（package-surface）

- [ ] 插件入口二选一：**函数插件**命名导出 `name`、`inject`、`Config`（interface + Schemastery 值同名）、`apply`；或**服务插件** default export service 类。**绝不混用**（default export 会让 Loader 丢弃四件套命名空间）。Host 入口可额外导出 Service Definition 类和错误类型，不导出测试便利值；同包测试用 `../src/...` 相对路径。
- [ ] 新包只有两种形态：Host 包或 Host+Client 包，都是动态插件包；不手写 `include`/`external`/roster 列表，不发明第三种 tsconfig。
- [ ] `exports` 只用标准键（见 packaging-and-distribution.md §10）。
- [ ] 依赖声明以 `verify-package-dependencies` 为准；内部依赖 `workspace:*`（dsh 家族）/`workspace:~`（其他）。
- [ ] 不新增 `resolve` hook。
- [ ] 包模块**不在模块作用域 `await`**（`for await`、`await using` 同样禁止）；在显式 `main()` 里启动异步工作。

### Remote / API

- [ ] 新的远程业务能力 = 新 service（自己的包或对象），`@Remote` 标在执行能力的具体方法上，不标转发包装器。
- [ ] Client 端类型从生成映射取别名（`TypertClientRemote['ns']`），不手写第二套。
- [ ] 线上载荷是 JSON，`@Remote` 不做输出端 decode；流用 `@Remote({ mode: 'stream' })`。
- [ ] 已发布的方法/字段名只增不改。
- [ ] 访问控制：`resources` 列全所触及资源；聚合结果逐项 `this.ctx.remoteAccess.allows(resource)`；调用者只从 `this.ctx.invocation.peer.principal` 读取，用户消息来源用 `principalOf(this.ctx.invocation)`。
- [ ] `packages/api` 只做通用编排，业务分支放到所属包，以投影数据或注册项送达。

### Client 组件

- [ ] Slot 组件通过注册的 inject 面拿数据（纯数据 + 窄动作集 + `hooks` 隔间），不读顶层大状态。
- [ ] props 传数据和回调，不传 React 节点。
- [ ] slot 注册值是模块作用域的稳定函数组件（不内联箭头、不在 render 内定义）。
- [ ] 组件不接收 Cordis `ctx`，不在组件体里 `subscribe`/`useSyncExternalStore`，feature `.tsx` 不 import service 类。
- [ ] 上下文来自当前 scope，不走全局字段；资源消费走 `useResource`。
- [ ] store 用法窄且显式，handle 在 `apply` 内建；`useLayoutEffect` 不是默认；effect 不把渲染派生数据推给父级。
- [ ] 构建调整走 tsdown 插件；样式用 CSS Modules，不用字面颜色/组件库/Tailwind；`style` 只放运行时计算值。
- [ ] `key` 表明其标识什么，可变列表不用 `key={index}`；各共享层不混入特定 feature 的分支。

### 会话 / 对话

- [ ] Session 派生值只通过 projection 读取；新的 Session 内计算注册为 unit，以发布值送达客户端。
- [ ] 冷读是最后手段：先查 projection 缓存，缺行给调用者显式状态。
- [ ] 保留遵循 `refCount == 0 && inflight == 0`；保留的字符串摘录先复制，避免拖住源大字符串。
- [ ] 节点计算增量、流式发布批量；节点构建/分组引擎、列表/seat 组件、Markdown 管道、用户消息模型都**不含业务分支或业务字段**。

来源：[defensive-patterns/README.md](../../DSH/docs/defensive-patterns/README.md)、[general.md](../../DSH/docs/defensive-patterns/general.md)、[package-surface.md](../../DSH/docs/defensive-patterns/package-surface.md)、[remote-and-api.md](../../DSH/docs/defensive-patterns/remote-and-api.md)、[client-components.md](../../DSH/docs/defensive-patterns/client-components.md)、[conversation-and-session.md](../../DSH/docs/defensive-patterns/conversation-and-session.md)

## 4. 扩展 cookbook 要点

- **工具插件**：在 `ctx.tools` 注册；首选类型化 `defineTool`（权威见 `cookbook/adding-a-tool.md`）；原始 JSON-Schema `ToolDefinition` 也可直接 `ctx.tools.register()`。
- **hook 插件**：`ctx.on('tools/pre-execute', async (exec, next) => ...)` 返回 `PreToolDecision`（`{ kind: 'deny', reason }` 或 `next()`）。选型：可重排策略层用 `tools/pre-execute`；单调最终拒绝用 `ctx.tools.guard()`；包裹分发生命周期（超时/重试/指标，只能替换 `exec.signal`）用 `tools/execute`；改写结果用 `tools/post-execute`；只观察最终结果用 `tools/result`。
- **UI 插件**：持久 `session/event` 记录 + 瞬时 `agent/assistant-stream` 帧，输入经 `agent.followup()`/`agent.steer()`；Web Client 的业务行注册 `ConversationNodeDefinition` 与 keyed Chat renderer。
- **协议驱动**：把线上对端适配到 `ctx.agents`；prompt 请求返回持久入队回执，不靠 `MessageId` 关联 `turn/end`；拆除用 `AgentHandle.dispose()` 达到静止。参考 `packages/acp/acp`。
- **forge 评审扩展**：Host 端 `ctx.forgePanel.registerLens(...)`，Client 端 `ctx.forgeChanges.describeLens/registerAnnotations` + `ctx.slots.inject('forge.diff.line.annotation', ...)`。
- **特性 → 机制**：系统提示用 `ctx.systemPrompt.section()`；工具过滤用 `ctx.tools.restrict()`（保持展示/查找/执行一致）；`system-prompt/assemble` 是专家级整体变换，监听者须自行保留 PTC/结构化输出贡献；计划任务经 `followup(…, {source:{kind:'schedule'}})`；权限询问在 `tools/pre-execute` 返回 `ask` 并经 `ctx.approval` 回答；模型适配器 `registerAdapter`；**每个注册都是 `ctx.effect` → HMR 自然可用**。没有任何一行需要修改 agent loop。
- 发布的应用经 `packages/bundle/*/cordis.patch.yml` 贡献 profile 层；可选 overlay 示例在 `apps/cli/config/examples/`。

来源：[extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)

## 5. 文档规则（向上游贡献时）

- 一个事实一个家：规则 → `defensive-patterns/`；理由 → Agent Notes；步骤 → cookbook；类型 → `subsystems/`；包契约 → 包 README；事故 → postmortem。其他地方只放链接。
- 写当前状态，不写历史/实现状态注释（"implemented!"、"future: …"）。
- **一段一物理行**（`verify-md-wrap`）；`ts` 代码块必须编译（`doc-typecheck`），不编译的标 `ts ignore-check`；逐字粘贴的类型用 ` ```ts type-equiv ` 并登记 `scripts/type-equiv.manifest.json`。
- 改了文档化的类型，同一变更更新所属 subsystems 页。中英文对（`.md`/`.zh.md` + `.i18n.yaml`）一起更新，`pnpm run verify-translation-pairing --write <pair>`。
- 注释/JSDoc 写完整契约，不写推理过程；点名确切的检查、类型、API，不用比喻。
- 字数预算：`scripts/doc-budgets.manifest.json`，超额先迁移、再压缩、最后才在 PR 中说明理由提高上限。
- 链接用相对 Markdown 路径（`verify-md-links`）。

来源：[AGENTS.md](../../DSH/docs/AGENTS.md)、[development.md](../../DSH/docs/development.md)

## 6. 跟踪上游破坏性变更

- 位置：`DSH/docs/upgrade-guide/<version>/<slug>/guide.md`（另有 `.zh.md` 与 `.i18n.yaml`）。每个版本目录（如 `v0.2.2-rc.4`）列出该版本相对上一版的破坏性变更，每条一个 slug 目录。
- 结构固定：frontmatter `kind: upgrade-guide` + 一句 `description`；`## Change`（变了什么、**谁受影响**）；`## Migration`（编号步骤，最后一步通常是"如何确认迁移成功"）。比当前根版本更早的版本目录是冻结的。
- 插件作者的读法：
  1. 升级前列出从当前版本到目标版本之间所有版本目录。
  2. 先扫所有 `description`（`grep -h '^description:' upgrade-guide/*/*/guide.md`），按关键词筛：你 import 的包名、`plugin`、`bundle`、`profile`、`Loader`、`cordis`、`export`、`peer`、`client`、`Remote`、你覆盖过的 row id、用到的事件/slot 名。
  3. 对命中的条目读 `Change` 判断是否受影响，按 `Migration` 步骤改，并用最后一步验证。
- 与插件作者高度相关的历史条目示例：`plugin-engines-dsh`（`engines.dsh` 优先）、`plugin-option-placement`（`--profile` 位置）、`plugin-install-over-installed`（HMR 下先删后装）、`experimental-package-composition`（profile 不自动装 peer、安装≠挂载）、`package-export-cleanup`（插件根导出的内部 helper 被移除）、`cordis-root-and-intercept-metadata`（`ctx.root` → `ctx[Context.root]`）、`cordis-loader-entry-validation`（YAML 1.2、畸形条目被拒）、`client-module-metadata`（自定义浏览器 bundle 需重建）、`subpath-plugin-display-manifest`、`official-bundle-lists`、`context-menu-target`、`session-status-package`。
- 依赖 `engines.dsh` 把支持范围限定在已验证的版本区间，跨大版本升级前按上述流程审一遍再放宽范围。

来源：[upgrade-guide/](../../DSH/docs/upgrade-guide/)、[upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh](../../DSH/docs/upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh/guide.md)、[development.md](../../DSH/docs/development.md)

## 7. 事故复盘中的插件作者教训

- **0001 default export 丢 inject**：命名空间插件与 default export 互斥，`unwrapExports` 会丢弃 `name`/`inject`/`apply`。未在 `inject` 声明而"顺便"读取的服务用 `ctx.get(name)`，不用 `ctx.<name>`（属性代理的祖先 fiber 遍历会被 shadow 打断）。至少一个测试要走真实 Loader；不调模型的头部操作无需 key，应进 CI。178 个绿单测 + 100% 覆盖也没拦住。
- **0002 `!!js` 只在 `config`/`disabled` 求值**：在其他条目元数据里写 `!!js` 会得到一个恒真的对象；条件组合用 overlay。snapshot refresh 是 fixture 生产而非正确性审查——`UNKNOWN_TOOL` 这类语义不可能项要独立断言。
- **0003 验证要指向确切 origin**：HTTP 200、构建成功、boot manifest 是不同事实；替换启动的新服务不能证明原页面变了。验收在原 URL 上外部观测（Web 会话可读 `$DSH_WEB_URL`）。回归测试必须能因所报告的机制而失败。
- **0004 共享前缀不是协议**：进程失败归因需要多个独立证据的合取；信息性诊断排除要精确，未知致命行 fail-closed；适配器保留下层 seam 的结构化错误，不替换成自己的泛化类别；平台相关行为需要原生边界的确定性 fake + 一条组装产品路径。

来源：[postmortem/README.md](../../DSH/docs/postmortem/README.md)、[0001](../../DSH/docs/postmortem/0001-acp-default-export-drops-inject.md)、[0002](../../DSH/docs/postmortem/0002-js-expression-disabled-filesystem-tools.md)、[0003](../../DSH/docs/postmortem/0003-web-agent-gui-feedback-loop.md)、[0004](../../DSH/docs/postmortem/0004-landlock-partial-notice-misclassified-child-failures.md)
