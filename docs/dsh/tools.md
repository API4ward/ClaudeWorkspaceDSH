# DSH 模型工具（tools）速查

> 从官方 DSH 文档提炼，面向写通用 DSH 插件的人。类型、事件签名以 `./DSH/docs` 原文为准；本文只做摘要和取舍。

## 1. 最小形态与注册

```ts
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'my-tool'
export const inject = ['tools']

export function apply(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'read_file',
    description: 'Read a file from disk.',            // 模型看到的说明
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute path' },
      limit: { type: 'number' },                       // 默认可选
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {                        // args 由 schema 推断类型
      return readFile(args.path, { encoding: 'utf8', signal: exec.signal })
    },
  }))
}
```

- 注册是 effect：插件 fiber 卸载即注销工具。schema 自动进入 system-prompt 组装，不需要手动写提示词。
- `ctx.tools.register(definition, options?)` 返回 disposer；同一层重名、或用保留名 `run_code` 会抛错。Agent 作用域内注册的工具会遮蔽同名全局工具。
- 注册借用的是只读定义：注册后不要改 schema、不要换回调。热替换 = 释放旧 effect 再注册新的；闭包里的可变状态仍是普通插件状态。
- `schemas()` 用白名单只投影 `name`/`description`/`parameters` 给模型；`output`、`execute`、`projectContent`、`finalizeContent`、`timeoutMs`、`isConcurrencySafe`、`presentCall`/`presentResult` 永远不会上线到模型请求。
- 入门教程：`user/develop/basic/tool.md`；生产级参考实现：`packages/shell/tool-bash`（三包结构）、`dsh-tool-fs`。

来源：[adding-a-tool.md](../../DSH/docs/cookbook/adding-a-tool.md)、[user/develop/basic/tool.md](../../DSH/docs/user/develop/basic/tool.md)、[subsystems/tools.md](../../DSH/docs/subsystems/tools.md)

## 2. Schema DSL：`ValueSchemaSpec` / `ParameterSchemaSpec`

- 参数和输出用同一套词汇 `ValueSchemaSpec`：`string`、`number`、`integer`、`boolean`、`null`、`array`、`object`、仅作者侧可用的 `json`、以及精确一选一的 `oneOf`。标量的 `enum`/`const` 必须与节点类型一致。
- **显式 object 节点必须写 `additionalProperties: true | false`**；参数根是隐式的开放 object（属性表），必填用每个属性上的 `required: true`。
- `{ type: 'json' }` 推断为 `JsonValue`，编译为无约束原始 schema——用来承载任意 JSON。
- 输出根可以是 object、array、标量或 `null`，按“诚实的值”选。
- 类型推断：`InferArgs<P>`（必填/可选键）、`InferValue<S>`；精确推断到 16 层容器，之后退化为 `JsonValue`；运行时校验仍走完整 schema。
- 校验失败：参数不符抛 `ToolArgsError`（`INVALID_ARGS`），返回值不符抛 `ToolOutputError`（`INVALID_TOOL_OUTPUT`），都走正常工具错误路径（`isError`），不会结束回合。
- DSL 表达不了的约束（非空字符串、正数、跨字段规则）在 `execute` 里自己检查，用 `ToolArgsError` 拒绝。
- 原始 JSON Schema（MCP、subagent、workflow、动态注册）走“强制子集” `JsonSchemaNode`：`assertSupportedJsonSchema()` 拒绝不支持的关键字（而不是假装接受）；`oneOf` 至少两支；空注解节点 = 任意 JSON。直接注册原始 schema 的工具自己负责入参校验。
- 工作间踩坑：`defineTool` 不写 `output` 时 `execute` 返回类型是 `never`——`output` 是必填的。

来源：[subsystems/tools.md § schema DSL / raw subset](../../DSH/docs/subsystems/tools.md)、[adding-a-tool.md](../../DSH/docs/cookbook/adding-a-tool.md)

## 3. `execute()` 合约与规范值（canonical value）

- **入参已校验、已冻结**：注册表把 `arguments` 物化为无损 JSON 并冻结，分配不透明 `exec.token`。`callId`、`name`、`arguments`、`agent`、`token`、`signal`、可选 `parent` 全部不可变。把 `args` 当只读。
- **只返回一个规范 JSON 值**：`execute` 返回 `output.schema` 推断出的值；注册表快照→校验→冻结→交给 `output.render(args, value)` 产出给模型的 `ContentBlock[]`。不要从 body 返回 content block，也不要让调用方从散文里解析 id/字段。
- **失败 = throw**：抛出或返回非法值都变成 `isError`。预期失败一律抛带稳定 `code` 的 `HarnessError` 子类——只有被抛出的 `HarnessError` 能在结果上保留 `error.name`/`error.code`。成功但“不理想”的领域结果（如进程非零退出）仍是成功值，由 render 解释。
- **尊重 `exec.signal`**：取消时停止在途工作，让 signal 的 reason 或依赖抛的 `AbortError` 原样冒出；注册表记为 `AbortError` + `ABORTED`。不要替换成普通 `Error`。异步工作要等自己的工作完全静止后再 settle——执行器不会硬杀同进程代码。
- 工具体缺少必需的 Agent/服务/打开的回合时抛 `ToolContextUnavailableError`（`TOOL_CONTEXT_UNAVAILABLE`）；未知工具 → `ToolNotFoundError`（`UNKNOWN_TOOL`）。
- `exec`（`ToolRunContext`）额外能力：
  - `exec.deferContext(userMessage)`：把一条上下文挂到**本次结果**上，loop 在 `tool/result` 之后才追加（组合工具转运嵌套上下文，或叶子工具产出插件来源的指令）。
  - `exec.concludeTurn()`：标记成功结果为本回合终点（`concludesTurn`），loop 在该 step 后停止；同 step 已提交的 next-step 工作仍会跑完。
  - `exec.agent.inject({ content, source: { kind: 'my-plugin' } })`：追加**下一次**模型请求可见的持久上下文——不唤醒空闲 agent。`kind` 必须在自己的插件里通过 `MessageSourceMap` 声明（V4 拒绝旧的 `{ kind: 'plugin', plugin }` 包装）。agent 可能已释放，要 try/catch。
- 可选 `timeoutMs`：协作式超时预算，由 `dsh-tool-call-timeout-policy`（`tools/execute` 包装器）执行；声明它等于承诺你会转发 `exec.signal`。

来源：[adding-a-tool.md § execute() contract](../../DSH/docs/cookbook/adding-a-tool.md)、[subsystems/tools.md § ToolDefinition / Execution](../../DSH/docs/subsystems/tools.md)

## 4. 并发：`isConcurrencySafe`

- 纯同步分类器 `isConcurrencySafe(args) => boolean`，**只有返回 `true` 才进并行组**；省略、抛错、非 `true`、参数非法一律独占（exclusive，形成顺序屏障）。对模型不可见。
- loop 按 `ToolExecutionMode`（`parallel` / `exclusive`）组成独占屏障 + 有界滚动池；结果仍按模型顺序依次过 post-execute 并写 `tool/result`。
- opt-in 的执行**不得修改父级拥有的状态**；共享状态必须容忍并发派发，记录器竞态只允许在可交换或失败即关闭（fail closed）时存在。
- `ToolBatchInput.maxParallelToolCalls` 可按批覆盖执行器并发上限。

来源：[subsystems/tools.md § ToolDefinition / Executors](../../DSH/docs/subsystems/tools.md)、[agent-lifecycle.md](../../DSH/docs/agent-lifecycle.md)

## 5. 条件激活与可见性

- `register(def, { when })`：`when({ agent, modelSelection, signal })` 在**每个拟议 step** 由 `ctx.tools.resolve()` 解析一次；`false` 同时排除声明与派发，reject 使 step 准备失败（回合以 `TOOL_ACTIVATION_FAILED` 结束）。条件里不能改注册或启动工具工作。
- 返回的 `ResolvedToolSet` 决定该 step 的工具声明、执行器 sections 和整批调用（含 PTC 子调用）；批次结束后 loop 释放它。没有 toolSet 时，条件注册不可执行。
- `ctx.tools.restrict({ allow?, deny? })`：对作用域继承来的**全局**工具加过滤；多个限制求交集；作用域自己的注册豁免。渐进披露 / ToolSearch 类功能用“替换一个作用域内的 restrict 注册”实现，注册表保证展示、查找、执行一致。
- 只按会话可见的工具：在注册/条件里判断，并在执行时再校验（不要只靠隐藏）。
- 每次工具集变化都会影响请求的工具声明（见 agent-and-context.md 的 KV cache 一节）；`exit_plan_mode` 的做法是 schema 常驻、执行时拒绝，以避免工具目录抖动。

来源：[subsystems/tools.md § ToolRestriction / Conditional activation](../../DSH/docs/subsystems/tools.md)、[tool-catalog.md](../../DSH/docs/tool-catalog.md)、[extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)

## 6. 长任务 / 后台工作

- 用生产者配置开关 `run_in_background`，经 `ctx.jobs.start({ kind, label, owner: exec.agent, run })` 注册。运行时负责 job id、会话栅栏、通用控制工具（`job_*`，来自 `dsh-tool-jobs`）、通知与 owner 清理。
- 成功的后台分支返回**类型化的规范句柄**，如 `{ kind: 'background', jobId }`；render 里可以写 `started background job bash-1`，但 PTC 模式绝不能靠解析这句散文拿 id。
- 预先已中止的调用是失败（不存在能满足成功 schema 的任务 id）。
- `ctx.jobs.start()` 发布 id 之后，用任务自有的取消信号而非 `exec.signal`：外层调用取消只是不再等待，不杀已发布的工作；生命周期归 `job_kill`、owner 释放和服务 teardown。前台工作仍绑定 `exec.signal`。
- spec 提供同步 `cancel`、不 reject 且在资源清理后才 settle 的 `done`，以及 pull 型 `output` 源或通过 `JobHandle` push 输出到 job 的输出环。

来源：[adding-a-tool.md § Long-running work](../../DSH/docs/cookbook/adding-a-tool.md)、[subsystems/jobs.md](../../DSH/docs/subsystems/jobs.md)

## 7. 执行管线与策略钩子

顺序（每个调用）：`tool/call` 落盘 → `tools/pre-execute` waterfall → `ctx.approval`（若 ask）→ 单调 guards → `tools/execute` waterfall（包住派发）→ 工具体 → `projectContent` → `tools/post-execute` waterfall → 归一化 → `finalizeContent` → `tools/result`（只读通知）→ `tool/result` 落盘 → 整批结束后注入 `additionalContexts`。

| 扩展点 | 用途 | 返回 |
|:--|:--|:--|
| `tools/pre-execute`（waterfall） | 可扩展的 allow/deny/ask 策略 | `PreToolDecision`：`allow` / `deny {reason, info?}` / `cancel` / `ask {reason?, displayReason?}` |
| `ctx.tools.guard(fn)` | 最终单调拒绝，后续监听器无法撤销 | `string \| ToolGuardDenial \| undefined`（没有 allow） |
| `tools/execute`（waterfall） | 超时、重试、指标；可替换但不能移除 `exec.signal` | `ToolExecutionResult` |
| `tools/post-execute`（waterfall） | 替换 content **或** value（二选一）、block、附加上下文 | `PostToolDecision`：`accept {content?|value?, additionalContexts?}` / `block {feedback, info?}` |
| `tools/result`（emit） | 观察冻结后的权威结果（审计、指标、捕获） | 无；观察者异常被隔离 |
| `tools/ptc-dispatch-log`（waterfall） | 改写 PTC 子调用的持久 content 副本 | — |

要点：
- 监听器调用 `next()` 走默认，返回决策即短路。**不能改写入参**（历史、审计、UI、执行必须一致）。
- `ask` 只有 approval 返回 `allowed-once` 才继续；被拒/取消/无应答服务/无 agent 都变成 `ApprovalError` 拒绝（`APPROVAL_REJECTED`/`APPROVAL_CANCELLED`/`APPROVAL_UNAVAILABLE`）。
- content 替换只是展示策略，不是保密：要对程序化调用方隐藏值，必须 block 或替换 value（value 替换会重新校验并重算 content/meta）。
- 优先不要把部署策略写进工具本身；策略用钩子挂在外面。

来源：[tool-execution-pipeline.md](../../DSH/docs/tool-execution-pipeline.md)、[subsystems/tools.md § Execution / Cordis API](../../DSH/docs/subsystems/tools.md)、[adding-a-tool.md § Execution policy](../../DSH/docs/cookbook/adding-a-tool.md)

## 8. PTC 模式

- PTC 模式下模型只看到 `run_code`；每个可见注册工具自动成为 `await tools.<name>(args)`，生成的 `ToolArgsMap`/`ToolOutputMap` 直接来自你的 schema。子调用重新进入同一条执行管线（带 `parent` token，记录 `tool/ptc-dispatch`）。
- 成功时 Promise resolve 为策略之后的**规范值**，不是渲染后的 content；失败 reject 为 `ToolCallError`，程序只能看 `name`、`toolName`、`message`（看不到内部 error code）。
- 因此把 `output.schema` 当作程序化 API 来设计：直接返回句柄和字段，必要时用标量/数组/null 根；人类解释留给 `render`。
- 中间值只在执行内存在，不持久化、不截断、无字节上限——工具自己的获取上限仍然重要。只有外层 `run_code` 的日志/结果受输出上限与 spill 管线约束。
- PTC 子调用不带 `additionalContexts`（保持 call/result 相邻），拒绝以绑定 reject 的形式返回。`presentationMeta` 对嵌套 Code 派发会跳过（无卡片）。

来源：[adding-a-tool.md § PTC mode](../../DSH/docs/cookbook/adding-a-tool.md)、[tool-execution-pipeline.md](../../DSH/docs/tool-execution-pipeline.md)、[subsystems/ptc-runtime.md](../../DSH/docs/subsystems/ptc-runtime.md)

## 9. UI 卡片与展示

模型结果（`output.render`）与 UI 卡片是两件事：

- `presentCall(args)` → `ToolCallView`（pending 卡）：`generic {title, kind?, rawInput?, content?, locations?}`、`terminal {title, description?, cwd?}`、`diff {title, diffs, locations?}`。
- `presentResult(args, { content, isError, meta? })` → `ToolResultView`：`generic`、`terminal`（输出+退出码）、`diff`（应用后的 hunk）、`read`、`search`（`shape: 'matches'|'paths'`，带 `truncated`/`total`）、`web`（`kind: 'search'|'fetch'`）。
- `output.presentationMeta(args, value)`：从同一规范值导出可重放的 JSON，持久化在 `tool/result.meta`，回放时交给 `presentResult`——卡片需要“结果时刻的事实”时用它，而不是持久化规范值。
- `ToolCallKind`（`read|edit|delete|move|search|execute|fetch|other`）决定 generic 卡图标；`locations: [{ path, line? }]` 让编辑器跟随文件。

硬规则：
- **纯函数**：presenter 在实时流和会话日志回放中都会跑——只能依赖 args（+结果），禁止 I/O、读会话状态、时钟/随机。需要旧文件内容或工作目录？放到持久 meta 或 UI 适配器里。
- **UI 专用格式不进模型结果**：```` ```console ```` 围栏、diff、相对化路径都不属于规范值或模型 content。
- `defineTool` 对展示路径软校验：旧的/畸形的参数让 presenter 返回 `undefined`（退回 generic），回放绝不能崩。
- 工具不 import 任何 UI/传输类型。
- **Web Client 不消费 `presentCall`/`presentResult`**：它传输原始 `tool/call`/`tool/result`（含 `meta`）；Client 插件在 `tool.call.toolview` keyed slot 注册线上工具名，自己在本地校验并从参数/content/meta 推导 props，畸形输入回退 generic 行。不要在 meta 里存 React props 或选中的卡片，不要把 Host 工具实现打进浏览器 bundle。

来源：[adding-a-tool.md § UI / Web Client](../../DSH/docs/cookbook/adding-a-tool.md)、[subsystems/tools.md § presentation vocabulary](../../DSH/docs/subsystems/tools.md)

## 10. 工具结果措辞规则（模型可见文本）

文档没有单列“措辞规范”，以下规则散落在各合约里，合起来使用：

- **`description` 和 `render` 是唯一的模型可见散文**；`render` 只写模型完成任务需要的概念，不写 UI、传输、实现词汇（UI 装饰见上节）。
- **结构化在值里，解释在 render 里**：id、句柄、计数放规范值；PTC 拿到的是值，不会读散文。
- **错误文本**：`ToolFailure.message` 是不带 `Error: ` 前缀的人类可读信息；`ToolErrorInfo { name, code, reason? }` 是结构化身份，**`reason` 保存原始面向用户的细节，持久化但不进入模型 content**。拒绝/阻断时 `reason`/`feedback` 就是模型看到的纠正信息——写成模型能据此改正下一步的话。
- **被截断要说清楚**：有上限的结果要让模型知道不完整（参考 `search` 视图的 `truncated`/`total`；`glob`/`grep` 超限时把完整列表 spill 并返回可读的 locator）。
- **注入的外部数据不是指令**：通过工具或 inject 带进来的外部内容用自己的 `MessageSourceMap` kind，不要冒充 `kind: 'user'`（Auto review 会把 user 来源文本当作可授权行动的任务指令）。
- **稳定**：工具 schema 与提示文本的任何变化都会改变请求前缀（见 agent-and-context.md）。不可用时优先返回结构化错误（如 `LSP_UNAVAILABLE`）而不是改 schema。

来源：[subsystems/tools.md § ToolFailure / ToolErrorInfo](../../DSH/docs/subsystems/tools.md)、[adding-a-tool.md](../../DSH/docs/cookbook/adding-a-tool.md)、[tool-catalog.md](../../DSH/docs/tool-catalog.md)、[upgrade-guide auto-review-user-sources](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/upgrade-guide/v0.2.1-rc.2/auto-review-user-sources/guide.md)

## 11. 测试工具

- **单元**：每个注册表/注册都要有 HMR 安全测试——释放贡献插件的 fiber，断言工具/监听器被清理。覆盖率门槛：`packages/*/*/src` 逐文件 100%（未覆盖行往往是该删的死代码）。
- **只 mock 昂贵/不确定的边界**（LLM adapter、网络、时钟），其余保持真实：工具调用测试保留真实注册表和管线，脚本化模型用 `MockAdapter`（参考 `makeBridgeHarness()`：loop + session store + tool registry + JSONL persistence，只 mock adapter）。
- **断言模型可见的东西**：请求/日志里的工具结果文本、`tool/result` 事件、持久状态或用户可见输出；e2e 要从外部重读文件/重跑命令验证世界，而不是信 agent 自述。
- **真实组合测试（必需）**：产品可见插件要从测试用 `cordis.yml` 经 Loader 启动；手搭 `ctx.plugin(...)` 不够。
- **快照**：非平凡的模型/协议/人类可见变化在同一 PR 增改无 key 的录制会话场景（`snapshots/session/` 等）；`test:snapshot:record`/`refresh` 后逐一审 diff。
- 有 key 的真实 API e2e 自行在无 key 时跳过；不要节省推理调用。
- 新工具包会被 `gen-tool-catalog` 的完整性守卫发现（glob `packages/*/tool-*`），需加入生成器启动清单；`tool-catalog.md` 只读查表，不手改。

来源：[testing.md](../../DSH/docs/testing.md)、[tool-catalog.md](../../DSH/docs/tool-catalog.md)
