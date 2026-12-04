# DSH 插件基础（速查）

面向编写任意 DeepSeek Harness（DSH）插件。框架层细节（生命周期、事件模式、loader 行）见 [cordis-framework.md](cordis-framework.md)。

## 1. 插件是什么

- DSH 里一切都是 Cordis 插件：模型 adapter、工具注册表、session log、agent loop 本身都是。没有可打补丁的"特权核心"，扩展方式是在旁边挂一个插件。
- 插件是一个 TypeScript 模块，框架加载时调用 `apply(ctx, config)`；`ctx` 是服务仓库，插件通过它注册能力。
- 插件通过 `cordis.yml` 行（profile / bundle patch / `--patch` overlay）挂载，路径须为绝对路径（patch 文件不改变 loader 解析模块路径的 profile 目录）。

本地试跑最小链路：`pnpm dsh web --patch ./scratch-plugin/cordis.yml`，overlay 内容为：

```yaml
- insert:
    - id: hello
      name: '/absolute/path/to/scratch-plugin/src/my-plugin.ts'
```

来源：[basic/index.md](../../DSH/docs/user/develop/basic/index.md)、[architecture.md](../../DSH/docs/architecture.md)

## 2. 三种插件形态

| 形态 | 写法 | 何时用 |
|---|---|---|
| 函数（模块导出） | `export const name`、`export const inject`、`export function apply(ctx, config)` | 绝大多数情况 |
| 对象 | `export default { name, inject, apply(ctx) {} }` | 需要把插件当值传递时；对象形态**必须**有 `apply` |
| 类 | `export default class X extends Service { static inject = [...]; constructor(ctx, config) { super(ctx, 'x') } }` | 向其他插件**提供服务**时 |

- `ctx.plugin(fn)` 可从代码挂载一个函数插件：裸函数无需 `apply`，Cordis 直接调用它，函数名只用于诊断。返回 **fiber**（插件实例的运行时句柄）。
- 类形态构造函数里只做同步初始化。`Service.init` 是"构造后运行的实例方法"的 symbol key（类插件用）。
- 插件元数据（`Plugin.Base`）：`name`（诊断/日志名）、`Config`（Standard Schema 校验器）、`inject`（必需服务）、`provide`（提供的服务名）、`intercept`。

来源：[basic/index.md](../../DSH/docs/user/develop/basic/index.md)、[cordis-api/registry.md](../../DSH/docs/cordis-api/registry.md)、[cordis-tutorial/02](../../DSH/docs/cordis-tutorial/02-lifecycle-and-effects.md)

## 3. name / inject / Config / apply

- `name`：诊断与 logger 名。
- `inject`：必需服务列表，数组 `['tools', 'llm']` 或对象 `{ tools: {...} }`（对象形式的值是该服务的 intercept 配置）。所有服务就绪前插件停在 PENDING，`apply` 内可保证 `ctx.<key>` 已就绪。
- `Config`：同名导出的 TS 接口 + schemastery schema（见 §5）。
- `apply(ctx, config)`：`config` 已经过校验并补齐默认值。
- `cordis.yml` 中的行顺序无关紧要；启动顺序由依赖决定。
- 服务名是每个应用一个扁平命名空间；自有服务要加独特前缀（harness 已占用 `tools`、`llm` 等简单名）。

来源：[cordis-tutorial/03-services.md](../../DSH/docs/cordis-tutorial/03-services.md)、[cordis-api/registry.md](../../DSH/docs/cordis-api/registry.md)

## 4. effect 与自动清理

**所有通过 `ctx` 的注册都是 effect**，插件卸载（配置编辑、HMR、显式 dispose、依赖服务消失）时自动撤销：

- `ctx.on(event, handler)` —— 监听器
- `ctx.plugin(child)` —— 子插件随父卸载
- 服务注册（`super(ctx, name)` / `ctx.provide`）
- harness 注册表：`ctx.tools.register(...)`、`ctx.llm.registerAdapter(...)` 等把返回的 disposer 挂到调用方插件上
- `ctx.effect(() => cleanup)` —— Cordis 不管理的资源（定时器、连接、watcher）

```ts
ctx.effect(() => {
  const timer = setInterval(tick, 5000)
  return () => clearInterval(timer)   // 卸载时运行
})
```

要点：

- `execute` 立即执行；disposer 在返回的 disposer 被调用或 fiber 卸载时运行（先到者），调用两次是 no-op。fiber 已 dispose 后调用会抛 `CordisError('INACTIVE_EFFECT')`。可传 `label` 便于 `getEffects()` 诊断。
- **顺序陷阱**：disposer 按注册逆序*启动*，但多个 async disposer 并发运行、无串行完成保证。有顺序要求的拆除放进**同一个** `ctx.effect()` 的 disposer 里逐步 await。
- 永远不要自己调用插件生命周期资源的 disposer，也不要手写 `removeListener` / `clearInterval` 簿记。
- `fiber.dispose()` 在全部（含异步）清理完成后 resolve，并递归卸载子插件。

来源：[framework/index.md](../../DSH/docs/user/develop/framework/index.md)、[cordis-api/fiber.md](../../DSH/docs/cordis-api/fiber.md)、[cordis-tutorial/02](../../DSH/docs/cordis-tutorial/02-lifecycle-and-effects.md)、[cordis-primer.md](../../DSH/docs/cordis-primer.md)

## 5. Config（schemastery）

```ts
import Schema from '@deepseek-ai/schemastery'

export interface Config { greeting: string; timeoutMs: number; mode: 'fast' | 'accurate' }
export const Config: Schema<Config> = Schema.object({
  greeting: Schema.string().default('Hello'),
  timeoutMs: Schema.number().default(30000),
  mode: Schema.union(['fast', 'accurate']).default('fast'),
})
export function apply(ctx: Context, config: Config) { /* 已校验、已补默认 */ }
```

- 默认值直接写在 schema 字段上；必填用 `.required()`。
- **不要把普通对象导出为 `Config`**——Cordis 要求实现 Standard Schema 接口的校验器。
- 配置非法 → 加载失败，fiber 进入 FAILED，带可定位的错误（如 `$.targets expected array`）。插件绝不在半配置状态启动。

### 设计规则

- **不硬编码可调值**：任何两个部署可能想设成不同值的东西都必须是配置字段。检验标准：能否不改代码、只改 `cordis.yml` 改变它。
- **Fail loud**：自洽约束写进 schema，让非法配置在加载期失败；schema 合法但引用了不可用资源/提供方的配置，插件应在能解析该引用时立即拒绝（服务引用需要依赖注入）。
- 发布到 bundle 时，用户的 override 会**整体替换** `config`（不深合并），所以默认值放在 schema 里，而不是 patch 里。

### Volatile 字段

- `Schema.xxx().volatile()` 标记每次操作都读取的字段；变化时不重挂插件，只更新稳定引用，用 `.get()` 读。仅 volatile 变化时 loader 向该实例发一次 `loader/volatile-update`（参数为变化路径），等值不通知。
- 值可在单次操作内（含跨 `await`）保存，不能留到后续操作。对象/数组是冻结的纯数据快照；函数、类实例、循环引用被拒。
- 只能在固定对象路径上声明（或整个 object/array）；数组、字典、union/intersect 分支、lazy、transform 内的独立引用被拒。
- 普通字段变化（含 `!!js` 表达式结果变化）仍走正常更新（重挂）流程。

来源：[basic/config.md](../../DSH/docs/user/develop/basic/config.md)、[cordis-tutorial/05-config.md](../../DSH/docs/cordis-tutorial/05-config.md)、[basic/publish.md](../../DSH/docs/user/develop/basic/publish.md)

## 6. HMR

- 由 `cordis.yml` 中的 `@deepseek-ai/dsh-hmr` 驱动（base 默认启用 config-only HMR；headless/SDK/ACP 关闭；sdk-minimal 不含）。
- 改源码：卸载旧实例（所有 effect 回卷）→ 加载新代码 → 重跑 `apply`。改配置：等同卸载 + 加载新实例。
- 正因注册都是 effect，HMR "自动就对"；**任何绕过 `ctx` 的副作用（模块级定时器、全局状态、未包 effect 的连接）都会在热重载后泄漏或重复**。
- 编辑 `cordis.yml` 时 loader 按 `id` diff：没有 `id` 的行每次读取都生成新 id，任何文件编辑都会让它被视为删除+新增并重挂——**行要写显式 `id`**。
- `dsh-hmr` 自身 `inject` 了 `timer`，并通过 logger 服务输出；独立跑 Cordis 时缺这些会静默 PENDING。

来源：[framework/index.md](../../DSH/docs/user/develop/framework/index.md)、[cordis-tutorial/06](../../DSH/docs/cordis-tutorial/06-composition-and-hmr.md)、[architecture.md](../../DSH/docs/architecture.md)

## 7. 服务插件（提供 / 消费）

### 提供

```ts
import { Service, type Context } from '@deepseek-ai/cordis'

declare module '@deepseek-ai/cordis' {
  interface Context { metrics: MetricsService }
}

export class MetricsService extends Service {
  static inject = ['llm']               // 服务也可依赖服务
  constructor(ctx: Context) { super(ctx, 'metrics') }
  record(event: string, value: number) { /* ... */ }
}
```

- 运行时：`super(ctx, 'metrics')` 立即注册为 `ctx.metrics`，随所属 fiber 自动移除。`Service` 子类本身就是插件，可 `export default` 或在 `apply` 里 `ctx.plugin(MetricsService)`。
- 编译期：`declare module '@deepseek-ai/cordis' { interface Context {...} }` 声明合并只提供类型，不生成代码；缺了运行时仍工作，但消费方失去类型安全。
- 消费方用 `import type {} from '<pkg>'` 拉入声明合并（运行时不导入任何东西）。
- 低层 API：`ctx.provide(name, value)` 注册当前 fiber 拥有的服务实现，返回 disposer；同 scope 已提供同名会抛错。`ctx.set` 只能由提供方 fiber 调用。

### 消费

- **必需依赖**：`inject = ['metrics']`。依赖在运行期也被跟踪：服务消失（提供方卸载/热替换）→ 所有依赖插件自动卸载，服务回来后重新加载。这正是配置中替换 provider 能生效的原因。
- **可选依赖，用处探测**：不写 `inject`，在用的地方 `ctx.get('metrics')?.record(...)`。`get` 默认 `strict=true`，只返回提供方 fiber 处于 active 的实现；未提供时为 `undefined`。
- **可选依赖，嵌套注入**：`ctx.inject(['metrics'], (ctx) => { ... })` 是 `ctx.plugin({ inject, apply })` 的简写——回调在服务可用时运行，服务变化时被卸载并重跑。适合"有该服务时才注册的那部分功能"（例如有 `ctx.tools` 才注册工具），回调内的注册随服务一起回卷。

### 服务隔离

`cordis.yml` 中用 `@deepseek-ai/cordis-plugin-group` 行 + `isolate: { shell: true }` 让一组插件看到自己独立的服务实例；代码层对应 `ctx.isolate(name, label?)`。隔离后的子上下文不会回落到外层注入的同名服务，未提供前读取会抛错。给单个 session 换一套能力用 agent preset，其中的服务行需要 `isolate` realm。

### 查内置服务

不要自己维护静态列表：服务名、公开方法、源码位置在各 [subsystem 页](../../DSH/docs/subsystems/core.md) 的生成区 `cordis-surface` 中；总表见 [capability-seams.md](../../DSH/docs/capability-seams.md)。

来源：[framework/service.md](../../DSH/docs/user/develop/framework/service.md)、[cordis-tutorial/03-services.md](../../DSH/docs/cordis-tutorial/03-services.md)、[cordis-api/context.md](../../DSH/docs/cordis-api/context.md)、[cordis-api/registry.md](../../DSH/docs/cordis-api/registry.md)、[cordis-api/service.md](../../DSH/docs/cordis-api/service.md)

## 8. 工具插件最小形态

```ts
import { defineTool } from '@deepseek-ai/dsh-tools'
export const inject = ['tools']
export function apply(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'greet',
    description: 'Greet someone by name.',
    parameters: { name: { type: 'string', required: true, description: 'Who' } },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute(args) { return `Hello, ${args.name}!` },
  }))
}
```

- `defineTool` 把 `parameters` 转成给模型的 JSON Schema、推断 `args` 类型、在 `execute` 前校验模型参数。`execute` 返回 `output.schema` 声明的规范值，`output.render` 单独生成模型可见内容。
- `ctx.tools.register()` 也直接接受原始 JSON-Schema `ToolDefinition`（MCP 工具即如此）。
- `@deepseek-ai/dsh-tools` 本身 `inject` 了 `systemPrompt`（工具 schema 进入系统提示组装）。
- 详细（嵌套 schema、后台任务、策略钩子、PTC、UI 卡片）见 [cookbook/adding-a-tool.md](../../DSH/docs/cookbook/adding-a-tool.md)；已发布工具清单见 [tool-catalog.md](../../DSH/docs/tool-catalog.md)。

来源：[basic/tool.md](../../DSH/docs/user/develop/basic/tool.md)、[cordis-tutorial/07](../../DSH/docs/cordis-tutorial/07-into-the-harness.md)、[cookbook/extension-cookbook.md](../../DSH/docs/cookbook/extension-cookbook.md)

## 9. 三角色 capability seam 模式

**seam** = 一个可替换能力的完整三角色组合（单个角色不叫 seam）：

| 角色 | 职责 | 例（Bash） |
|---|---|---|
| Service Definition | 拥有 `ctx.<key>` 的 Cordis `Service`（抽象类或具体注册表，**不是** TS `interface`）及 Request/Result 类型 | `dsh-shell` |
| Service Provider | 继承/实现该服务 | `dsh-bash-local`、`dsh-bash-sandbox` |
| Consumer | `inject` 该服务使用它，常见为模型工具 | `dsh-tool-bash` |

- 依赖方向：Provider → Definition，Consumer → Definition；**Provider 与 Consumer 互不依赖**。
- 换 provider 只改 `cordis.yml` 行，Definition 与 Consumer 不动；依赖跟踪会让所有 `inject` 该服务的插件对新实现干净重启。
- Definition 拥有 Request/Result 类型；Definition 在调用方依赖后应很少变化。
- 默认值在显式 `resolve(request): Spec` 步骤中解析，不要在 `run()` 里藏 `?? default`。
- **不要预先拆分**：只有当角色需要独立演进/替换时才拆成独立包；简单工具插件不需要。一个包可同时拥有多个角色（如 `dsh-user-approval`）。
- 新增能力时三个角色都要设计。

骨架：Definition `export abstract class MyCapService extends Service { constructor(ctx) { super(ctx, 'myCap') } abstract execute(req): Promise<Res> }` + `declare module` 合并；Provider `class MyCapLocal extends MyCapService {...}`，`apply` 中 `ctx.plugin(MyCapLocal)`；Consumer `inject = ['tools', 'myCap']` 注册工具调用 `ctx.myCap.execute()`。

### 用 capability-seams.md 查表

[capability-seams.md](../../DSH/docs/capability-seams.md) 是生成文件：顶部一张 mermaid 图（包 → `ctx.<key>` → 实现/消费者），其后是一张表，列为 `ctx key | Role | Owner | Implementations | Direct consumers | Companion plugins | Note`。`Role` 取值 `core`（主干服务）/ `seam`（可替换能力）/ `service`（独立服务）等。用法：`grep -n 'ctx.<key>'` 定位行 → 看 Owner 包（Definition 所在）、Implementations（可参考的 provider）、Direct consumers（可参考的用法）、Note（契约一句话）。决定"该 inject 什么 / 去哪写 provider"时先查这里。

来源：[practice/index.md](../../DSH/docs/user/develop/practice/index.md)、[glossary.md](../../DSH/docs/glossary.md)、[architecture.md](../../DSH/docs/architecture.md)、[capability-seams.md](../../DSH/docs/capability-seams.md)

## 10. LLM adapter 要点（provider 型插件示例）

- 继承 `LlmAdapter` 实现 `async *stream(options: GenerateOptions)`，`apply` 中 `ctx.llm.registerAdapter(config.providers, adapter)`（`inject: ['llm']`）。
- chunk 协议：每个 `block-start` 必有匹配 `block-end`；`index` 从 0 递增；`tool-call-delta.argumentsDelta` 为原始 JSON 文本；`usage` 在 `finish` 前；`finish` 是最后一个 chunk。
- 不能支持的 `GenerateOptions` 字段 → 抛带稳定 code 的 `LlmError`，不要静默丢弃。自定义 code 走 `LlmError.fromFailure`；普通 `Error` 不会被自动转换。
- 每个 provider HTTP 请求必须合并 `attributionHeaders()` 并转发 `options.signal`。
- 可覆写 `resolveModel(provider, model, signal?)`（返回 context/reasoning 元数据）与 `listModels()`。
- 密钥用 `apiKey: !!js process.env.MY_API_KEY` 之类在行 config 中注入，不硬编码。

来源：[practice/llm-adapter.md](../../DSH/docs/user/develop/practice/llm-adapter.md)

## 11. 运行时动态配置（Plugin Manager）

Standard / Creator 模式提供 Plugin Manager 与只读运行时检查（`tool-cordis`）。插件配置属于当前 profile、影响其所有 session、跨重启持久。agent 可写一个"仅配置 bundle"（patch 插入如 `@deepseek-ai/dsh-mcp-client` 行），用 `plugin_manager install_bundle` 安装；HMR 开启时同一会话即可生效。核验 `application: applied`；`restart-required` 表示尚未激活，failed 需修配置。禁用/移除也走 Plugin Manager。

来源：[practice/dynamic-cordis.md](../../DSH/docs/user/develop/practice/dynamic-cordis.md)
