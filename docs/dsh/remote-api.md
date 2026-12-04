# DSH Remote API 速查（Host ↔ Client）

从 DSH 官方文档提炼的 `ctx.remote` 开发参考：Host 侧怎么声明 Remote 服务、Typert 怎么生成契约、流和错误怎么走、Client 怎么调用和测试。机制细节以原文为准；本页只保留开发插件时要遵守的契约。

调用分层：`remotes → gateway → connection → webserver`。依赖方向：Host 状态 → Remote 传输 → Client model → UI adapter → Slots → React。

来源：[api-gateway.md](../../DSH/docs/api-gateway.md)、[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)

## 1. Host 侧声明 Remote 服务

- 所有者是 Host 根 Context 上的 Cordis service。继承 `TypertRemoteService`，构造函数里显式绑定 service key 和 wire namespace：`super(ctx, 'notesController', { namespace: 'notes' })`；不传 namespace 时默认等于 service key。已有其他基类的服务改用 `readonly typertRemote = bindTypertRemote(this, serviceKey)`。
- 只有标了 `@Remote` / `@RemoteScope` 的方法进入生成的 Client 类型和运行时贡献；未标记的方法无法经 `ctx.remote` 调用。
- `@Remote` 参数：导出名字符串，或 `{ name?, mode?, resources? }`。`@RemoteScope(key, option?)`：先经 `ctx.typert.contexts` 把身份解析成 scoped Context，再从该 Context 取服务调用；第二参数是导出名或 `{ name?, resources? }`。`@RemoteScope` 只生成 scoped 调用接口。
- **装饰哪个方法**：签名已符合 wire 约定时，直接标业务方法本身。只有形状必须变化（补 `signal`、调参数顺序、换导出名）时才写 `remoteExport*` 适配器，适配器调用未改名的业务方法。defensive rule 同时要求：装饰器标在真正执行能力的具体方法上，不标在只做转发的通用包装上。
- 一个新的 Remote 业务能力 = 一个新服务（独立包或独立对象），不往已有的大服务里逐个加方法；按业务边界拆，与调用方数量无关。
- `packages/api` 只放通用编排（传输、调用形状、Session 生命周期），不放业务分支。

```ts
export class NotesController extends TypertRemoteService {
  constructor(ctx: Context) { super(ctx, 'notesController', { namespace: 'notes' }) }

  @Remote('list')
  async remoteExportList(agent: Agent, signal: AbortSignal): Promise<NoteRow[]> {
    return await this.list(agent, signal)
  }
}
```

同时在 `declare module '@deepseek-ai/cordis' { interface Context { notesController: NotesController } }` 里声明 service key。

来源：[cookbook/adding-a-remote-api.md](../../DSH/docs/cookbook/adding-a-remote-api.md)、[api-gateway.md](../../DSH/docs/api-gateway.md)、[defensive-patterns/remote-and-api.md](../../DSH/docs/defensive-patterns/remote-and-api.md)

## 2. 签名的严格约束

strict 生成器对 Remote 方法的要求（不满足则构建失败）：

- 公开、非 static 的实例方法，有具体实现；不能是泛型方法。
- 参数必须必填、具名、简单标识符：不能解构、不能有默认值、rest 参数或可选参数。
- 可同步返回值或返回 Promise。
- 支持协作取消的方法，**最后一个参数**必须是全局类型的 `signal: AbortSignal`；它记录在 descriptor 里、不进 `args`。生成的 Client 方法接受一个可选的末尾 `AbortSignal`。
- 普通 JSON 可表示的类型自动生成 strict schema。复杂 Host 对象（如 `Agent`、`Session`、workspace 类）不能直接上 wire，必须有唯一的 `TypertLookupMap` 声明，并在运行时用 `ctx.typert.lookups` 注册默认 provider；声明和 provider 缺一个就会构建失败或首次调用失败（`gateway/lookup-unavailable`）。
- lookup 对象只能出现在顶层参数位置。例：Host 签名里名为 `agent` 的 `Agent` 参数生成 wire 字段 `agentId`，Gateway 调用前把 id 解析成活对象。`agent` / `session` lookup 由 Session Controller 负责：复用活 Agent、自动恢复冷会话、对并发恢复去重；恢复失败抛 `session/not-found`，所有权冲突抛 `session/agent-busy`。
- 一个 `@Remote` 方法恰有一个 lookup 参数、且存在同名同 wire 身份的 `TypertContextMap` 时，生成的 scoped 签名会省掉该身份参数（`ctx.remote.goals.create(agentId, req)` 对应 `agentCtx.remote.goals.create(req)`）。
- wire payload 必须是 JSON（二进制按字段表达；`Uint8Array` 结果走 binary Remote transfer，Client 侧声明收窄为 `ArrayBuffer` 背书）。`@Remote` 方法不做输出侧 decode，由生成的 codec 和 Gateway 校验结果。
- 已经暴露给 Client 的方法名、字段名只增不改；改名需要单独变更、单独评审。
- Client 侧类型从生成结果取别名（如 `type SessionRemote = TypertClientRemote['session']`），不手写第二套。

来源：[api-gateway.md](../../DSH/docs/api-gateway.md)、[defensive-patterns/remote-and-api.md](../../DSH/docs/defensive-patterns/remote-and-api.md)、[subsystems/typert.md](../../DSH/docs/subsystems/typert.md)

## 3. 访问控制与调用者身份

- 每个 Remote 方法都受 `dsh-api-remote-access` 管控；非 owner 的 Peer 调用时，Gateway 先解析调用触及的资源，再问 `ctx.remoteAccess.decide()`。被拒的调用不会解析 lookup，也不会激活 Agent。
- 资源身份来源顺序：`@Remote({ resources })` / `@RemoteScope(key, { resources })` 的 per-kind reader → 声明了 `resource` 的 lookup 参数或 scoped Context → `typert.resources` 的默认字段或 resolver。多数方法不需要写 reader；但方法触及的每个资源都必须能被识别，漏掉的资源不会被检查。
- 资源种类由拥有身份类型的包在 `TypertResourceMap` 里 merge 声明；`global` 是内建的无身份资源。
- 返回多个资源的方法用 `this.ctx.remoteAccess.allows(resource)` 逐项过滤。
- 调用者只从 `this.ctx.invocation.peer.principal` 读，绝不从参数读。已释放的 Peer 被拒为 `gateway/peer-disposed`。

来源：[subsystems/typert.md](../../DSH/docs/subsystems/typert.md)、[defensive-patterns/remote-and-api.md](../../DSH/docs/defensive-patterns/remote-and-api.md)

## 4. 流方法（stream mode）

- `@Remote({ mode: 'stream' })` 标记返回 `Iterable`、`AsyncIterable` 或 `RemoteStream<Out, In>` 的方法。Gateway 经多路复用的 `/api/remote.mux` WebSocket（或进程内 carrier）逐项投递 Host 产出的值。
- Host 别名：`type RemoteStream<Out, In = never> = AsyncIterable<Out> & { readonly [STREAM_UPLINK]?: In }`。`In` 声明上行（Client → Host）条目类型。
- 上行不进 `args`，也不进参数列表。Host 方法通过 `this.ctx.invocation.uplink<In>()` 读取：只能调一次（第二次抛错），单消费者；Client 结束上行时迭代结束。Gateway 用生成的 `In` codec 校验浏览器发来的每一项。
- `this.ctx.invocation` 还提供 carrier 取消信号与可选的 `uplinkWindow`（缓冲上行帧的字节上限）。
- Client 侧生成的流方法返回 `RemoteStreamHandle<Out, In>`：可 `for await` 迭代下行，提供 `send(item)`、`end()`（半关闭上行，幂等）、`dispose()`（取消逻辑流）。**调用方法即打开流**：既不迭代也不 dispose 的 handle 会让 Host 流一直活着。一个 handle 只代表一代连接。
- 典型流方法形状：`@Remote({ mode: 'stream' }) async *follow(signal: AbortSignal): AsyncIterable<Frame>`，每一代连接先发完整 baseline，再发增量。
- 重连：Gateway mux 恢复物理 WebSocket；每个 `RemoteStream` 在 Connection 发布可用 generation 时重开自己的逻辑源。carrier 故障可重试；业务错误、非法首项、协议违规对该逻辑流是终止性的。普通转发通知不重放，有状态的域需要 baseline、cursor 或显式查询。
- 边界：Remote 只处理一请求一结果的 unary 调用和 stream 方法。Session 事件流、分页、增量 reduce、projection、实体子流要用独立的数据协议，不能伪装成 Remote 方法。需要 RPC 信封之外响应（如下载）的功能注册精确的 Connection Fetch 路由。

来源：[api-gateway.md](../../DSH/docs/api-gateway.md)、[subsystems/typert.md](../../DSH/docs/subsystems/typert.md)、[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)

## 5. 失败：单一 `RemoteError` + 代码表

- Remote 失败只有一个类 `RemoteError`。领域代码通过 declaration merging 并入 `RemoteErrorDetailsMap`，在失败点 `throw new RemoteError(code, message, details)`。
- 不要建领域错误类族，不要写出口映射函数。与本端点无关的异常不预分类，Gateway 会折叠成 `gateway/internal`。只在需要把任意 provider 异常归类为某个领域代码时写 `catch`，并把原异常挂到 `cause`。
- 代码格式 `<domain>/<reason>`，放置规则：
  - 只有一个生产者：声明在生产包里，紧挨 throw。
  - 多个包产生：声明在双方共同依赖的最低层领域包（如 `session/not-found` 在 `core/session`）。
  - carrier 代码 `gateway/bad-request`、`gateway/cancelled`、`gateway/internal` 在 protocol 中声明，Gateway 基础设施代码在 gateway 中声明：直接用，不复制。
  - 不跨 wire 的本地失败不进代码表，用调用方自己的类型表达。

```ts
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'note/not-found': { readonly noteId: string }
  }
}
throw new RemoteError('note/not-found', `no note "${noteId}"`, { noteId })
// 归类 provider 异常：new RemoteError('note/rejected', msg, { noteId }, { cause: error })
```

- Gateway 基础设施错误码（`TypertGatewayErrorCode`）包括 `gateway/arguments-invalid`、`gateway/input-invalid`、`gateway/lookup-not-found`、`gateway/lookup-unavailable`、`gateway/context-not-found`、`gateway/peer-disposed` 等；缺 provider、未知身份、binding 不匹配、参数多或少、schema 失败都在进入或离开业务代码时失败。

来源：[cookbook/adding-a-remote-api.md](../../DSH/docs/cookbook/adding-a-remote-api.md)、[subsystems/typert.md](../../DSH/docs/subsystems/typert.md)

## 6. 生成管线与包声明

- `@Remote` 必须位于 Loader entry plugin 包里；所有者是抽象 seam 时，controller 放在 `packages/api/` 下对应包。
- 根构建：`scripts/generate-typert.ts` 先做 source-only 的 Host 分析（以 Host aggregate 为唯一 `ts.Program` 种子），在包编译前写出 Remote 声明；然后 Host tsdown、Client tsdown、Web 构建。包内配置按 `DSH_BUILD_FACE` 返回当前阶段的 entry；普通 Client 插件在 Client 阶段同时产出 Node loader entry 和浏览器 bundle。
- 每个贡献包把生成文件写到自己的 `lib/`（不是源码目录）：

| 文件 | 消费者 | 内容 |
|---|---|---|
| `typert.host.js` / `.d.ts` | Host Loader / Host 类型 | Host 侧反射、strict descriptor、schema 注册 |
| `typert.remote-client.js` | `api-remotes` | 可挂载的 `TypertRemoteContribution`（descriptor + 运行时 codec） |
| `typert.remote-client.d.ts` | Client 类型 | `TypertRemoteNamespaceMap` / `TypertRemoteScopeMap` 的 declaration merge |
| `typert.remote-client.d.ts.map` | 编辑器 | 从 `ctx.remote.x.y` 跳回 Host 的 `@Remote` 源方法 |

- package.json 增加两个导出和 protocol peer 依赖（生成器会校验 exports 与 `files`，只为提供对应 entry 的贡献包生成产物）：

```json
{
  "exports": {
    "./typert": { "types": "./lib/typert.host.d.ts", "default": "./lib/typert.host.js" },
    "./remote": { "types": "./lib/typert.remote-client.d.ts", "default": "./lib/typert.remote-client.js" }
  },
  "peerDependencies": { "@deepseek-ai/dsh-typert-protocol": "workspace:*" },
  "devDependencies": { "@deepseek-ai/dsh-typert-protocol": "workspace:*" }
}
```

- Client 应用只组装 `@deepseek-ai/dsh-api-remotes`：它把选中业务包的 `/remote` 子路径作为运行时值导入，经 `ctx.remote.$mount()` 挂载，并转出同一批 declaration merge。新增一个 Host Remote 包是 Client 组合 owner 的显式选择，要在 `api-remotes` 里登记；业务组件不单独加载 Gateway 或业务包的 Remote JS。
- **何时重新生成**：改了签名、代码表、namespace、导出名、参数、返回值、lookup、Context、取消签名，或增删装饰器，都必须跑 `pnpm run build:lib`（Host 先生成 strict 契约，Client 再编译打包）。只改实现体不用重生成。`build:lib:host` 已刷新时可只跑 `build:lib:client`；干净 worktree 不能跳过 Host 阶段。只重编前端无法从 Host 装饰器推出新类型。
- SRC 回退：Host 经 `node --import tsx/esm` 从源码启动时不跑 Typert 编译插件，装饰器仍记录弱 descriptor 供分发（不读 TS 类型、不生成 Zod、不支持可选/解构/默认/rest）。Client 拒绝挂载缺 strict codec 的 SRC descriptor，其类型和 codec 永远来自最近一次生成的 `lib/typert.remote-client.*`。
- 开发：`pnpm run dev:web` 先完整构建一次，再启动源码 Host 并 watch 重建 Client bundle；watch 不分析 Host 装饰器，契约变了仍要 `build:lib`。

来源：[api-gateway.md](../../DSH/docs/api-gateway.md)、[cookbook/adding-a-remote-api.md](../../DSH/docs/cookbook/adding-a-remote-api.md)

## 7. Client 侧调用

- **调用方插件**自己在 `inject` 里同时声明 `remote` 和 `remote.<namespace>`。只挂载贡献的 assembly、或不调该 namespace 的上层 runtime 不代为声明。
- 引入类型：`import type {} from '@deepseek-ai/dsh-api-remotes/client'`。调用点直接写 `ctx.remote.<namespace>.<method>(...)`：不要 `Pick<ClientRemote, …>` 收窄、不要手写方法签名、不要 wire 中继对象。scoped 调用写 `agentCtx.remote.<namespace>.<method>(...)`。
- `ctx.remote` 是普通对象上的具体函数，不是 Proxy；每个 namespace 是注册为 `remote.<namespace>` 的 traced Cordis 子 Service，最后一个方法撤下后卸载。卸载贡献会一并移除 descriptor 与方法、中止进行中调用，留在外部的旧方法句柄再调用会被拒。
- unary 结果是 `RemoteResult<T>`，**不会 reject**。就地 `if (!result.ok)` 分支，按 `code` 判别（不用 `instanceof`），code 分支会自动收窄 `details`。异常流场景写 `throw result.error`（它是真 Error）；捕获方用 `isRemoteFailure`（来自 `@deepseek-ai/dsh-api-gateway/client`）区分 Remote 失败和本地缺陷，缺陷要重新抛出。不要写防御性 catch：组装错误就该崩。
- 调用方中止 unary 调用时，结果是错误分支上的 `gateway/cancelled`，不是 throw。
- 固定 Host 事实：`ctx.remote.$host` 的 `home`、`isLoopback` 是普通读取（无订阅、无 generation 计数）；首个 ready 帧前 `home` 为 `undefined`。重连后经 `ctx.on('connection/reset')` 或领域自己的 remote 事件刷新。
- 转发事件：`ctx.remote.$on(event, listener)` 把白名单内的普通事件投递到根 Client Context，scoped waterfall 事件投递到解析出的 Session Context；waterfall listener 返回结果、调用 `next()` 或 reject。
- feature 包只依赖生成的服务面，不依赖 Gateway 实现或 Host 包的运行时 entry。feature 包可以经 `dsh.client.external` 请求 `packages/api/` 下某行的运行时值，但不能请求另一个 feature 插件的行。

```ts
export const inject = ['remote', 'remote.notes']
const result = await ctx.remote.notes.list()
if (!result.ok) {
  if (result.error.code === 'note/not-found') return []
  throw result.error
}
return result.value.map(row => row.title)
```

来源：[cookbook/adding-a-remote-api.md](../../DSH/docs/cookbook/adding-a-remote-api.md)、[api-gateway.md](../../DSH/docs/api-gateway.md)、[subsystems/typert.md](../../DSH/docs/subsystems/typert.md)、[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)

## 8. 把 Remote 流接成 Client 资源

拥有某类内容的包可以在 `ResourceProtocolMap` 声明协议值类型，并在自己的 `ctx.effect` 里 `ctx.resources.register({ protocol, open })`。`open(address, { signal })` 返回 `RemoteResult` 帧流（先当前状态、再每次变化一帧），signal 中止时必须停止；失败是 `ok: false` 帧，流里 throw 属于编程错误。一个协议只能有一个 provider。组件用 `useResource<P>(address)` 读取，不自己手写订阅缓存。

来源：[subsystems/client-resources.md](../../DSH/docs/subsystems/client-resources.md)、[defensive-patterns/client-components.md](../../DSH/docs/defensive-patterns/client-components.md)

## 9. 测试

- Owner 侧：断言抛出的 code。catch 后用 `remoteErrorOf(failure)` 取回失败，再 `toMatchObject({ code, details: {...} })`。不要用 `toEqual` 深比较错误对象，不要断言 `instanceof`。
- Client 侧替身返回真实实例：从 `@deepseek-ai/dsh-client-test-runtime` 取 `RemoteError` 和 `TestRemote` 的值导入（从 `api-remotes` facade 值导入会加载未构建的 assembly 链）。`new TestRemote(ctx, { notes: { list: () => Promise.resolve({ ok: false as const, error: new RemoteError(...) }) } })`；`TestRemote.$host` 是可直接赋值的普通字段。
- 验证顺序：
  1. `pnpm run build:lib`（签名、代码表、namespace、导出名变化时必做）。
  2. `pnpm run typecheck`：同时检查 Host 和 Client program；code 合并进了不可达的包会在这里变红。
  3. `npx vitest run <owner spec> <client spec>`。
  4. 端点到达产品可见界面时，按测试策略补录 recorded-session snapshot。

来源：[cookbook/adding-a-remote-api.md](../../DSH/docs/cookbook/adding-a-remote-api.md)
