# Cordis 框架与 DSH 扩展点（速查）

Cordis 是 DSH 底层 vendored 的插件框架。插件形态、Config、服务写法见 [plugin-basics.md](plugin-basics.md)；本文讲运行机制和"插件挂在哪"。

## 1. 五个核心概念

- **插件**：函数（可带 `inject`/`apply`）、`{ apply }` 对象、或 `Service` 子类；挂载到当前 context。
- **Context 是服务仓库**：服务占用稳定的 `ctx.<key>`（`ctx.tools`、`ctx.llm`、`ctx.sessions`…），其他插件按 key 找服务，而不是 import 具体实现。
- **用 `inject` 表达依赖**：加载顺序由服务需求表达，不手写启动序列。
- **类型化事件**：服务通过声明合并声明事件名，按 `emit`/`waterfall`/`parallel`/`serial`/`bail` 分发。
- **注册是可逆 effect**：prompt section、工具 schema、adapter、provider、listener 都经 `ctx.effect()` 或 `ctx.on()` 安装，重载/拆除可预测地回卷。

实践规则：行为封装成插件（工具流水线事件归 `ctx.tools`，模型流归 `ctx.llm`，live agent 协调归 `ctx.agents`）；**拦截与策略用事件，直接能力调用用服务方法**。

来源：[cordis-primer.md](../../DSH/docs/cordis-primer.md)

## 2. 生命周期与 Fiber

每个已加载插件实例拥有一个 **fiber**（`ctx.fiber`）：

```
PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED
                 ↘ FAILED
```

| 状态 | 含义 |
|---|---|
| PENDING | 已声明，必需服务未就绪（合法状态，不报错） |
| LOADING / ACTIVE | `apply` 运行中 / 已完成 |
| FAILED | `apply` 或配置校验抛错 |
| UNLOADING / DISPOSED | disposer 运行中 / 全部拆除 |

- 必需服务消失 → ACTIVE 的依赖插件自动卸载；服务回来 → 重新加载。
- `ctx.plugin(p, config?)` 创建子 fiber：继承父 context，生命周期独立，随父卸载。返回值 `Fiber & PromiseLike<Fiber>`，await 它在加载完成时 settle（配置或启动错误时 reject）。
- `fiber.dispose()`：移除全部注册、递归卸载子插件、等所有异步清理完成后 resolve。其他 Fiber API：`state`、`config`、`name`、`assertActive()`、`getEffects()`、`await()`、`restart()`、`update(config, noSave?)`、`rawConfig`/`effectiveConfig`（详见 cordis-api/fiber.md）。
- **"插件什么都不输出"的首要排查：它是不是 PENDING**。遍历 `ctx.registry.values()` → `runtime.fibers`，检查 `fiber.state === FiberState.PENDING`。PENDING fiber 不会保活 Node 事件循环。
- 依赖链常被忽略：如 `dsh-tools` inject `systemPrompt`，`dsh-hmr` inject `timer`——缺提供方就静默 PENDING。查某包 inject 了什么：[config-catalog.md](../../DSH/docs/config-catalog.md) 每个包条目的 `inject` 行。

来源：[framework/index.md](../../DSH/docs/user/develop/framework/index.md)、[cordis-tutorial/02](../../DSH/docs/cordis-tutorial/02-lifecycle-and-effects.md)、[cordis-tutorial/06](../../DSH/docs/cordis-tutorial/06-composition-and-hmr.md)、[cordis-api/fiber.md](../../DSH/docs/cordis-api/fiber.md)、[cordis-api/registry.md](../../DSH/docs/cordis-api/registry.md)

## 3. Context API 速记

| API | 用途 |
|---|---|
| `ctx.plugin(p, cfg)` / `ctx.inject(deps, cb)` | 挂载插件 / 服务可用时运行回调（`ctx.plugin({ inject, apply })` 简写，服务变化时卸载重跑） |
| `ctx.effect(fn, label?)` | 可清理副作用 |
| `ctx.on` / `ctx.once` | 监听（返回 disposer；`once` 首次调用后自我移除） |
| `ctx.emit/parallel/serial/bail/waterfall` | 分发事件（§4） |
| `ctx.get(name, strict=true)` | 不经 inject 读服务；未提供为 `undefined` |
| `ctx.provide` / `ctx.set` / `ctx.accessor` / `ctx.mixin` | 低层服务存储与绑定 |
| `ctx.extend(meta)` / `ctx.isolate(name, label?)` / `ctx.intercept(name, cfg)` | 派生子 context：附加元数据 / 独立服务 scope / 服务拦截元数据 |
| `ctx.registry` / `ctx.reflect` / `ctx.events` / `ctx.logger` / `ctx.loader` | 运行图句柄；`ctx.loader` 是启动应用的 Loader |
| `ctx.timer`（`interval/timeout/throttle/debounce`） | 可自动清理的定时器帮助函数（需 timer 插件） |

继承自框架的内部事件：`internal/plugin`、`internal/status`、`internal/service`、`internal/update`（waterfall，不调 `next()` 保留当前实例）、`internal/config`、`internal/get/set`、`internal/listener`、`internal/dispatch`；loader 事件：`exit`、`loader/config-update`、`loader/entry-init`、`loader/partial-dispose`、`loader/patch-context`、`loader/volatile-update`。

来源：[cordis-api/inherited.md](../../DSH/docs/cordis-api/inherited.md)、[cordis-api/context.md](../../DSH/docs/cordis-api/context.md)、[cordis-api/registry.md](../../DSH/docs/cordis-api/registry.md)

## 4. 事件分发模式

分发模式是事件**公共契约的一部分**；一个事件只能用其声明的模式分发。harness 新事件用 `@mode` 标签记录模式。

| 模式 | 调用 | 语义 |
|---|---|---|
| `emit` | `ctx.emit(name, ...args)` | 同步广播，按注册顺序；返回值/promise **不等待、不收集** |
| `parallel` | `await ctx.parallel(...)` | 所有监听器并发，一起 await；无返回值 |
| `serial` | `await ctx.serial(...)` | 按序 await；第一个非 `null`/`false`/`undefined` 返回值胜出并停止后续 |
| `bail` | `ctx.bail(...)` | serial 的同步版 |
| `waterfall` | `ctx.waterfall(name, ...args, next)` | 环绕中间件（下节） |

监听选项 `EventOptions`：`prepend`（插到已有监听器之前；布尔第三参即此简写）、`global`（无视 context filter 检查）。

### waterfall：必须调用 `next()`

- 监听器收到 `(...args, next)`。`next()` 调用下一个监听器，最终调用传给 `ctx.waterfall` 的最内层默认实现；值通过 `next()` 的返回值向外传播。
- **只观察/注解的监听器必须 `return next()`（或 await 后加工再返回）**。不调用 `next()` = 短路（veto）：下游监听器和默认行为全被吞掉。日志监听器忘了 `next()` 会静默破坏所有人。
- 协作式监听器通常修改共享 request/decision 对象后委托；也可整体替换结果，下游只看到替换后的结果。
- 单一决策事件里，拥有决策的策略监听器可以故意不调用 `next()`。
- `prepend: true` 仅在必须先于普通注册运行时使用。
- 包装 decision 时保留原字段，例如 `agent/pre-step` 的 enter 决策用 `{ ...decision, messages }` 以保留 `startsRequestSeries`。

```ts
ctx.on('tools/pre-execute', async (exec, next) => {
  if (!(await isAllowed(exec))) return { kind: 'deny', reason: 'Denied by policy.' }
  return next()
})
```

来源：[cordis-primer.md](../../DSH/docs/cordis-primer.md)、[framework/events.md](../../DSH/docs/user/develop/framework/events.md)、[cordis-tutorial/04-events.md](../../DSH/docs/cordis-tutorial/04-events.md)、[cordis-api/events.md](../../DSH/docs/cordis-api/events.md)、[architecture.md](../../DSH/docs/architecture.md)、[cookbook/extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)

## 5. 类型化事件（声明合并）

```ts
declare module '@deepseek-ai/cordis' {
  interface Events {
    'my-plugin/ready'(payload: { id: string }): void
    'my-plugin/transform'(input: string, next: () => Promise<string>): Promise<string>
  }
}
```

- 命名约定 `namespace/action`（扁平事件命名空间）。
- 监听别的包的事件时 `import type {} from '@deepseek-ai/dsh-tools'` 拉入其声明合并。
- **Cordis 事件 ≠ session 事件**：`turn/*`、`step/*`、`tool/call`、`tool/result`、`compaction/*`、`user/message`、`assistant/message` 等是持久 session event 类型，不是同名 Cordis 事件。要观察它们，监听 `session/event` 并检查 `event.type`。
- `ctx.on()` 本身是 effect，插件卸载即移除。

来源：[framework/events.md](../../DSH/docs/user/develop/framework/events.md)、[cordis-tutorial/04-events.md](../../DSH/docs/cordis-tutorial/04-events.md)

## 6. Loader 与 cordis.yml 行

### 行的字段

```yaml
- id: greeter            # 稳定标识；loader 按 id diff
  name: './greeter.ts'   # 包名或绝对路径
  disabled: true         # 保留行但不挂载
  config: { ... }        # 交给插件 Config schema 校验
```

- **始终写 `id`**：无 id 的行每次读取生成新 id，任何文件编辑都导致它被重挂。
- `disabled` 改回后，插件及所有等它服务的 PENDING 插件一起加载。
- 组：`name: '@deepseek-ai/cordis-plugin-group'`、`group: true`、`config:` 为子行列表，整组一起加载卸载；`isolate: { <service>: true }` 给组独立服务实例。

### 分层组合（profile / bundle / patch）

- **profile**：Harness home 中的命名组合，列出叠加的 bundle、安装的树外插件、用户自己的 `cordis.patch.yml`。模板：`web`、`headless`、`sdk`、`sdk-minimal`、`acp`。
- **bundle**：分发 Cordis 配置行及其代码的格式（`package.json` 的 `dsh.bundle` 指向 patch 文件）；`dsh-base` 是 web/headless/sdk/acp 的共享首层（`sdk-minimal` 例外，自带完整树）。
- 应用顺序（从空列表开始）：profile 的 bundles（按序）→ profile `cordis.patch.yml` → home `$DSH_HOME/cordis.patch.yml` → 各 `--patch`（argv 顺序）。后层按行胜出。
- patch 操作：
  - `- insert: [ {id, name, config...}, ... ]` 插入新行；
  - `- id: <existing>` + `config:` / `disabled:` 覆盖已有行。
- **config 是替换不是合并**：覆盖某行时整个 `config` 值被替换，必须重述该行需要的所有键（不只改动的那一个）。
- `preset` patch 在该声明的 `config.plugins` 内部做同样操作，层优先级相同。
- 查看实际启动树：`dsh --profile web --dump-config`；打印出的任何行都可被自己的 patch 替换。

### `!!js` 规则

- 由 `@deepseek-ai/cordis-plugin-include` 解析为表达式节点。**只在两处生效**：
  - `config` 内：在声明的 inject 激活后、对该插件 context 求值（可用 `ctx.serviceName`、`process.env.X`）；
  - `disabled`：每次挂载决策时对 loader context 求值，可按平台/环境开关行。
- 其他元数据（`name`、`id`、`inject`…）保持字面量，写表达式只会被当作普通 truthy 数据。
- Include 保留嵌套行表达式直到目标激活。环境决定挂哪些插件时用 overlay。
- 表达式结果变化视作普通字段变化，走重挂流程（volatile 例外见 plugin-basics §5）。

来源：[cordis-primer.md](../../DSH/docs/cordis-primer.md)、[architecture.md](../../DSH/docs/architecture.md)、[basic/publish.md](../../DSH/docs/user/develop/basic/publish.md)、[cordis-tutorial/05](../../DSH/docs/cordis-tutorial/05-config.md)、[cordis-tutorial/06](../../DSH/docs/cordis-tutorial/06-composition-and-hmr.md)、[framework/service.md](../../DSH/docs/user/develop/framework/service.md)

## 7. 动态 Cordis（运行时改插件配置）

Standard / Creator 模式下有 Plugin Manager（`ctx.pluginManager`，模型工具 `plugin_manager`）和只读运行时检查（`dsh-tool-cordis`）。配置写入当前 profile、跨重启保留。典型流程：agent 写一个仅配置 bundle（patch 插入如 `@deepseek-ai/dsh-mcp-client` 行）→ `plugin_manager install_bundle` → HMR 下当场生效。验收看 `application: applied` 并实际调用一次工具；`restart-required` = 未激活；failed = 需修配置。

来源：[practice/dynamic-cordis.md](../../DSH/docs/user/develop/practice/dynamic-cordis.md)、[architecture.md](../../DSH/docs/architecture.md)

## 8. "插件，而不是改 loop"

- 没有特权核心：新行为必须挂到**已文档化的扩展点**；改 loop 本身必须同步更新 architecture 的扩展点地图。cookbook 的 feature→mechanism 表里"没有一行修改 loop"。
- **模型可见即已记录**：每次模型请求必须能从 session log 重建。新的模型可见输入需要 session event；改现有消息内容的插件注册纯 message projection。
- 作用域：经 `agent.ctx` 的注册是该 agent scope 可见且 scope 生命周期；scoped 注册不向子 agent 继承；同名 scoped 工具/section/变量遮蔽全局版本（shadowing）。`tools.restrict` 按交集过滤全局工具集。
- 关于单个 agent 活动的事件用该 agent 的 carrier 分发（scoped dispatch）；关于注册表本身的事件不过滤。

来源：[architecture.md](../../DSH/docs/architecture.md)、[cookbook/extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)、[glossary.md](../../DSH/docs/glossary.md)

## 9. 主要扩展点（插件挂哪）

### 服务

| 服务 | 一句话 |
|---|---|
| `ctx.tools` | 作用域化工具注册表 + 受保护执行流水线；`register`、`restrict`（可见集过滤）、`guard`（单调最终拒绝）、`execute` |
| `ctx.systemPrompt` | prompt section 与工具 schema 组装；`section()` 支持排序和 scope 遮蔽 |
| `ctx.llm` | LLM adapter seam；`registerAdapter(providers, adapter)` |
| `ctx.agents` | Agent 接口与 live 注册表；`create(...)`，UI/编辑器集成驱动它；`agent.inject()` 加模型上下文，`followup()`/`steer()` 投递输入 |
| `ctx.agentLoop` | 默认驱动（modelSelection、inbox 状态） |
| `ctx.sessions` | 追加式 SessionEvent 日志；扩展 `SessionEventMap` 加持久状态 |
| `ctx.sessionProjections` | 注册折叠已提交事件的 projection 单元 |
| `ctx.sessionPersistence` | session 存储后端 seam（`create/open/stat/list/export`） |
| `ctx.shell` / `ctx.subprocess` / `ctx.terminals` / `ctx.sandbox` | shell 后端 / 进程派生 / 持久终端 / 进程沙箱 |
| `ctx.fs` | 文件系统 provider（策略可挂 `fs/*` 事件） |
| `ctx.commands` | 人类斜杠命令，不经模型 turn |
| `ctx.jobs` | 后台任务 |
| `ctx.approval` | 审批回答（配合 `tools/pre-execute` 返回 `ask`） |
| `ctx.subagents` | 子代理 provider 注册表 |
| `ctx.goals` / `ctx.compaction` / `ctx.sessionTitle` / `ctx.webhookRuntime` | 同会话目标 / 上下文压缩 seam / 会话标题唯一 provider / 外部 webhook 启动 session |
| `ctx.credentials` / `ctx.settings` | 密钥引用 seam（按操作解析）/ 设置表单（基于 volatile Config 字段） |

### 事件

| 事件 | 模式 | 一句话 |
|---|---|---|
| `agent/created` | serial | agent 创建后、排队工作前；做 per-agent 初始化 |
| `agent/pre-step` | waterfall | 接受/改写/拒绝本步要进入的消息（`reject` 或 `enter`）；必须 `next()` |
| `agent/request` | waterfall | （已弃用）调整请求控制项，不能改 provider/model/effort |
| `agent/request-error` | waterfall | 请求失败恢复（重试、溢出压缩） |
| `agent/turn-stopping` | serial | turn 即将停止；可 steer 再走一步；无 `next()` |
| `agent/assistant-stream` | emit | 进程内流式帧（start / chunk / end），用于 live UI |
| `agent/status`、`agent/error`、`agent/disposed`、`agent/inbox/*` | emit | 状态与 inbox 观察 |
| `tools/pre-execute` | waterfall | 可重排的策略层：allow / deny / ask |
| `tools/execute` | waterfall | 包住派发生命周期（超时/重试/度量），只能替换 `exec.signal` |
| `tools/post-execute` | waterfall | 显式变换结果或附加上下文 |
| `tools/result` | emit | 观察不可变的最终结果（审计、度量） |
| `llm/stream` | waterfall | 包住模型流 |
| `session/event` | emit | 持久事实广播；UI/遥测/`/loop` 从这里读 |
| `approval/request` | waterfall | 策略代替用户回答审批 |
| `system-prompt/assemble` | waterfall | 专家级整体组装变换，返回值权威；过滤工具优先用 `ctx.tools.restrict()` |

### 去哪查

- [capability-seams.md](../../DSH/docs/capability-seams.md)：所有 `ctx.<key>` 的 Role、Owner、实现、直接消费者、Note。按 `ctx.<key>` grep 表格行。
- [event-producer-consumer.md](../../DSH/docs/event-producer-consumer.md)：生成表 `Event | Mode | Declared in | Dispatchers | Listeners`。按事件名 grep：Mode 给出分发契约，Declared in 指向类型声明（源码行号），Listeners 列出可参考的现成监听实现。末尾另有"非 harness / 未声明事件字符串"表（如 `agent/request`、`internal/*`、`loader/volatile-update`）。
- [config-catalog.md](../../DSH/docs/config-catalog.md)：每个可加载包的 config 声明原文（含 JSDoc）及其 `inject`、`refs`、`source`；写 `cordis.yml` 行或查依赖时看。
- [tool-catalog.md](../../DSH/docs/tool-catalog.md)：每个已发布工具的名称、描述、JSON Schema，以及"工具包 → 模型可见名 → Requires → Writes"映射表；避免工具名冲突、参考 schema 风格。
- 类型与完整签名：各 [subsystem 页](../../DSH/docs/subsystems/core.md) 的生成区 `cordis-surface`；Cordis 自身 API：[cordis-api/](../../DSH/docs/cordis-api/context.md)。
- 功能→机制对照：[cookbook/extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md) 的 feature→mechanism 表；回合流程：[architecture.md](../../DSH/docs/architecture.md) "Turn flow"。

来源：[architecture.md](../../DSH/docs/architecture.md)、[cookbook/extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)、[event-producer-consumer.md](../../DSH/docs/event-producer-consumer.md)、[capability-seams.md](../../DSH/docs/capability-seams.md)、[config-catalog.md](../../DSH/docs/config-catalog.md)、[tool-catalog.md](../../DSH/docs/tool-catalog.md)
