# DSH 会话事件与持久化速查

> 从官方 DSH 文档提炼：会话日志模型、插件自定义事件、格式版本、持久化类型变更的确认流程、会话持久化后端、存储域（storage domain）。签名以原文为准。

## 1. 会话 = 只追加的事件日志

- `Session` 是 `SessionEvent` 的只追加日志，唯一事实来源；模型历史由 `deriveMessages()` 派生，不另存。每条事件有连续的 `seq`、`time`、按 `type` 判别的 `data`；surface 事件还可带 `surfaceOp` 与 `sourceEventSeqs`。
- **所有 `event.data` 必须是无损 JSON**：`Session.append` 在源头运行时校验，不可序列化的数据直接抛错，坏事件永远进不了日志。
- 追加 API：`session.append(inputs: readonly SessionEventInput[])`，每项是 `[type, data]`，surface 事件为 `[type, data, { surfaceOp, sourceEventSeqs? }]`（surface 必填、log-only 禁止）。观察者失败被隔离，不影响已提交的追加。热路径不阻塞 I/O。
- 实时通知：`session/event`（emit）；SDK/UI 要可重放数据就订阅它，而不是 `agent/*`。
- 需要立即持久的生产者显式 `await ctx.sessions.flush(session)`；loop 不在回合边界等待 flush。

来源：[subsystems/session.md](../../DSH/docs/subsystems/session.md)、[subsystems/core.md § Sessions](../../DSH/docs/subsystems/core.md)

## 2. 核心事件词汇

| 事件 | 是否 surface | 说明 |
|:--|:--|:--|
| `turn/start` / `turn/end` | 否 | 回合括号；`turn/end.reason` 来自 `TurnEndReasonMap` |
| `step/start` / `step/end` | 否 | 一次模型调用 + 其工具执行 |
| `system/message` | 是 | 渲染后的系统提示（节点 0，变化时替换或 in-history 追加） |
| `developer/message` | 是 | 增量会话变化（工具增删块），引用定义它的 `headerSeq` |
| `user/message` | 是 | 人类提示、`inject` 注入上下文、目标续轮——`source` 区分 |
| `assistant/message` | 是 | 每次成功调用的助手消息 + 嵌入的紧凑定时流 + `usage?`；中断时 `interrupted: true` |
| `assistant/attempt` | 否 | 未产生消息的失败/重试/取消尝试，保留其流 |
| `tool/call` | 否 | 模型原样的 `arguments` 字符串（未解析） |
| `tool/result` | 是 | 模型可见结果、可选 `error {name, code, reason?}`（仅 `isError` 时）、可选 `meta`（工具私有展示数据，须 JSON） |
| `request/header` | 否 | `EpochHeader`（call config、adapter 默认、工具 schema）；系统提示不在其中 |
| `request/context` | 否 | 路由容量与 `systemPromptUpdate` 模式，仅在变化时记 |
| `session/end-seed` | 否 | 种子/继承前缀的边界标记，只能由构造器和 `buildForkSeed` 创建 |

- `TurnEndReasonMap`：`completed`、`aborted {reason}`、`blocked`、`error {error: LlmFailure}`、`max-tokens`、`interrupted`（仅崩溃恢复合成）、`forked`（仅 fork 种子合成）。可扩展。
- 生成的全量清单（含各插件合并进来的事件）见 `persistence-catalog.md`。

来源：[subsystems/session.md § SessionEventMap / TurnEndReasonMap](../../DSH/docs/subsystems/session.md)、[persistence-catalog.md](../../DSH/docs/persistence-catalog.md)

## 3. 插件自定义会话事件

### 3.1 log-only 事件（正式持久化类型）

```ts
declare module '@deepseek-ai/dsh-session/types' {   // compaction 的合并写法；以所在包实际导出为准
  interface SessionEventMap {
    'my-plugin/changed': { /* JSON payload */ }
  }
}
```
- 合并进 `SessionEventMap` 的事件都是 **log-only**：不是 `SurfaceEventType`，不带 `surfaceOp`，不进入派生历史（模型看不到）。
- 事件属于回合内还是可以出现在回合之间，由拥有它的插件决定；核心不会因为没有打开的回合而拒绝未知事件。
- 若一组事件在 Web Client 里组装成同一个 Conversation Node，族内每个事件都要携带或能独立推导同一个稳定业务 id。
- 开/关括号类事件（如 `compaction/start|end`）：`session/end-seed` 之前未闭合的开括号来自已结束的生命周期，可视为失效。核心崩溃修复只闭合 turn/step/tool，不管你的括号。
- 想让事件**改变已有消息内容**：声明处加 `@messageProjection`，并 `ctx.sessions.registerMessageProjection({ type, project })` 注册纯解释器（见 agent-and-context.md §4）。
- 新增事件类型 = 持久化类型变更，要走 §5 的确认流程（普通事件新增属于自动 `same-version`）。

### 3.2 实验性插件记录 `plugin:*`

- 实验包可在 `PluginRecordMap` 里声明，用 `appendPluginRecord()` 追加带 `ignorable: true` 的 `plugin:<segments>` 事件；用 `pluginRecordOf()` 读，`data` 是 `unknown`，**使用前必须由拥有者校验**（可能是旧版本写的）。
- 这些声明不进入 `SessionEventMap` 和已发布的持久化 schema，列在 `experimental-persistence-catalog.md`。调用方限制见 session 包 README。

### 3.3 新的消息来源

- 给注入消息定义自己的 `MessageSourceMap` kind 也是持久化类型变更（`user/message` 的 source 槽）。带 `@persistenceAttribution` 限定、且前后策略一致的新 kind 属于 `same-version`。

来源：[subsystems/session.md § Plugin-contributed log-only events / Plugin records](../../DSH/docs/subsystems/session.md)、[subsystems/compaction.md](../../DSH/docs/subsystems/compaction.md)、[persistence-changes/README.md](../../DSH/docs/persistence-changes/README.md)

## 4. 会话格式版本

- **当前写入版本**只有一个权威：`packages/core/session/src/types.ts` 中的 `SESSION_FORMAT_VERSION`。包版本、codec 名、fixture 文件名、投影缓存版本都不是权威。
- `session-format-status.md` 记录：`latestFinalizedVersion: 4`（已接受的兼容基线，检查点 `persistence-changes/finalized/v4.json`）与 `latestReleasedVersion: 4`（证据 tag `dsh-v0.2.0-rc.2`）。alpha/beta/RC 发布同样产生已发布格式义务。
- V4 仍可在满足读者兼容规则并记录审查的前提下**同版本演进**；版本升级需要更高的 writer 版本和它自己的 header 迁移（不能复用 3→4）。
- 文件：JSONL v0 为 `session.jsonl[.zstd]`，v1+ 为 `session.vN.jsonl[.zstd]`；已提交的代际文件永不重命名、替换或删除。读打开在内存中迁移；写打开先编码、验证、独占发布新代际，再写入。
- 迁移是静态的相邻链：每个 `vN → vN+1` 一个库包（`dsh.sessionFormatMigration`），由 `gen-session-format-catalog` 生成目录；插件是否挂载不影响历史可读性。
- **何时升版本**：只有当有效判别字段无法阻止不安全解释时。结构变化先做读者兼容评估，而不是自动升版本。升级流程：在共享 `release/*` 分支加 writer、codec、identity 迁移，再由子分支加具体变换；按 Stage 接口（`transformEvent`/`transformRun`/`finish`）逐产物实现；先归档旧 schema 并加 `historical-formats/vN.*` 文档；为快照创建后继而不改前驱。通用插件开发**几乎不需要**升版本。
- 措辞：一般行为说“当前格式”“下一个相邻版本”，只有固定迁移输入输出等才写具体数字。

来源：[session-format-status.md](../../DSH/docs/session-format-status.md)、[adding-a-session-format-version.md](../../DSH/docs/cookbook/adding-a-session-format-version.md)、[architecture.md § Session log](../../DSH/docs/architecture.md)

## 5. 什么算持久化类型变更，以及确认流程

**范围**：清单（`persistence-schema.json`）覆盖逻辑 `SessionHeader`、物理 JSONL 头行、事件信封，以及仓库中**每个**声明的事件（含所有 `SessionEventMap` 合并）；被引用的类型按传递关系计入根摘要。所以改一个被事件 payload 引用的共享类型，也会改动多个事件的摘要。

**不算**：注释、源码位置、别名、擦除的 brand、`readonly`、字段/联合/交集的无害重排（会产生 catalog diff 但摘要不变，只需重新生成，不需确认）。**算**：属性名、值类型、可选性、元组顺序、数值枚举值、兼容性注解（`@persistenceAttribution` 等）。`unknown` 等不透明类型内部不比较；纯行为变化不在此机制范围内。

| 检测到的变化 | 要求 |
|:--|:--|
| 事件 body 新增可选属性（含整个子树） | `same-version`（自动） |
| 必填属性改为可选 | `same-version`（自动；需说明读者如何处理缺失） |
| 新增普通事件类型 | `same-version`（自动） |
| 新增更高的 `data.version` 且保留全部旧 payload 选项 | `same-version` |
| 给 user/developer source 槽新增经 `@persistenceAttribution` 限定的 kind（策略一致） | `same-version` |
| 可选改必填、新增必填、改已有类型、删除/重命名属性或事件 | 兼容性审查后显式 `--decision same-version`，或 `version-bump` |
| 改 Session header 或事件信封 | 兼容性审查；header 版本变化必须 `version-bump` |

**兼容判断原则**：旧读者能保留已接受数据的必需含义，或安全忽略可选特性并保留不透明记录，或在执行/修改/恢复截断之前拒绝不支持的必需数据 → 可保持版本。新读者必须保持历史含义与可读性。类型差异本身不能证明“旧读者会安全处理未知字段”。读者按名字拒绝的属性声明为可选 `never` 并加 `@persistenceReserved`。

**流程**（仓库根目录）：
1. （可选预览）`pnpm --silent run verify-persistence-changes --json`，看报告的 root、路径、变化种类、`requiresCompatibilityReview`。
2. 写双语说明 `.artifacts/persistence-change.prose.json`：`{ en: { summary, compatibility, verification }, zh: {...} }`——compatibility 要讲清两个方向的读者行为，verification 写实际执行过的检查。
3. 记录：
   ```sh
   pnpm --silent run persistence-changes --record <yyyy-mm-dd-slug> --prose .artifacts/persistence-change.prose.json --json
   # 被标记需审查且不升版本时加 --decision same-version；否则报 decision-required
   ```
   生成四件套：`<slug>.md`、`<slug>.zh.md`、`<slug>.i18n.yaml`、`<slug>.schema.json`，并刷新 catalog 与清单。不带 `--prose` 生成的草稿会被验证拒绝。
4. 源码之后又变了：`--update <slug>`（未被接受、无依赖的终端记录才能更新；已接受的历史保留，新建后继）。
5. 跑 owner 的行为测试，再 `pnpm run doc-sync`（检查清单/catalog 新鲜度、完整历史、双语配对）。`ok: true` 不能替代这些检查。
6. 评审方独立比较：`pnpm --silent run persistence-review --before <base.schema.json> --after docs/persistence-schema.json`（`--check` 只验证当前树与已确认历史一致，不能证明有人审过）。

- 工作间实践里常见的配套命令：`pnpm exec tsx scripts/persistence-formats.ts --write`、`pnpm run gen-persistence-catalog`（见 `docs/plugin-rules.md` 第 5 节）。

来源：[reviewing-persistence-type-changes.md](../../DSH/docs/cookbook/reviewing-persistence-type-changes.md)、[persistence-changes/README.md](../../DSH/docs/persistence-changes/README.md)、[persistence-catalog.md](../../DSH/docs/persistence-catalog.md)

## 6. 会话持久化后端（`ctx.sessionPersistence`）

- 抽象服务 `create`/`open(id, 'read'|'write')`/`stat`/`list`；所有日志读写都经过 `SessionHandle`（`read`/`append`/`flush`/`close`）。单写者：已有 owner 时再 `open(id,'write')` 抛 `SessionAlreadyOwnedError`；在读句柄上写抛 `SessionReadOnlyError`。
- 写后批处理：`session/event` 同步路由到写句柄的有界窗口；`session/flush` 取消等待并排空；后台写失败会保留事件、暂停自动路径，下次显式 flush 重试并抛给调用者。
- **崩溃恢复不截断回合**：持久层返回物理有效的连续日志（只丢弃撕裂尾部）；由 agent-loop resume 追加 `interruptedTurnClosers`（缺失的工具错误结果、未关的 `step/end`、`turn/end {kind:'interrupted'}`）。只读观察者（session-query）只在内存里补齐。
- 格式拒绝：读不了的日志抛 `SessionFormatUnsupportedError`（不同于损坏的 `SessionPersistenceCorruptionError`）。
- `SessionHeader`（格式版本、cwd、`isSeeded` 等）与日志分离，不进 `SessionEventMap`，也不进 `deriveMessages()`。
- `stat`/`list` 返回 `SessionPersistenceSnapshot`（`header`、`formatStatus?`、不透明 `revision`、`eventCount?`、`sizeBytes?`、`location?`）；`revision` 相等可视为未变，用于读模型缓存。
- 后端：`dsh-session-persistence-jsonl`（默认，Zstandard 帧、逐批 fsync）、`dsh-session-persistence-sqlite`（可选，首次打开导入 JSONL）。
- Fork：`ctx.sessions.fork(source, boundary?, childId?)`，边界必须是回合之间的稳定位置；`seed` 回放用 `ctx.agents.create({ sessionId, seed, meta })`。

来源：[subsystems/persistence.md](../../DSH/docs/subsystems/persistence.md)、[subsystems/session.md § Live-session fork API](../../DSH/docs/subsystems/session.md)

## 7. 非会话数据：存储域（`ctx.storageDomain`）

插件自己的持久状态（设置以外的业务数据）**不要**写进会话日志，用存储域。

```ts
const spec = defineDomain({
  name: 'my_plugin',            // 须匹配 UNIT_NAME_RE
  version: 1,
  global: { /* schema + initial */ },
  tables: { items: domainTable<ItemId, Item>(ItemSchema) },  // zod schema
})
// static inject = ['storageDomain']
const domain = await ctx.storageDomain.open(spec)   // 调用方负责 domain.close()
```

- 结构：`ctx.storage` 是后端名称表（`json`、`sqlite`），不做 I/O；`ctx.storageDomain`（= `ctx.storage.domain`）是类型化 API；路由由 domain 插件配置（默认 `backend` + 按域名 `routes`）。
- `DomainSpec`：`name`、`version`、`layout?: 'single' | 'per-record'`、`compatibleVersions?`、`invalidRecords?: 'backup-and-skip'`（仅用于可丢弃的派生数据）、`global?`、`tables`。全局 schema 不能接受 `null`（`null` 表示“从未写过”）。
- `open` 严格按序失败：`already-open` → `backend-not-found` → `facet-unsupported` → 后端 `version-mismatch`/`malformed-medium` → 记录校验 `invalid-record`。
- **读同步、写排队**：读取来自内存权威状态；每次写（`put`/`delete`/`deleteMany`/`update`/`global.set`）在每域一条链上排队，**先到达后端持久，再改内存，再发 `domain/changed`**。所以写入完成前内存值不变——并发修改要在服务里自己保留最后提交的状态。`update(key, fn)` 是原子读改写。后端报 `unknown-state` 时域被隔离，需 close 后重开。
- `domain/changed`：持久之后发出，`put` 带新值（无旧值），`deleted` 是墓碑；只在进程内；监听器同步抛错只记警告。
- **版本**：兼容升级 = 提高 `version`，把仍可读的旧版本列进 `compatibleVersions`，并让当前 schema 能解码旧记录（旧记录缺的字段设为可选）。读不会重写旧值，读者必须接受混合代际；跳过中间版本的用户也要能读。存储域**没有值迁移器**；不兼容变化需显式、可恢复的升级。需要能退回旧读者时先做一致备份。

来源：[subsystems/storage.md](../../DSH/docs/subsystems/storage.md)

## 8. 快速判断清单

- 模型需要看到它？→ 必须是 surface 事件（通常是带自有 source 的 `user/message`），见 agent-and-context.md。
- 只是审计/状态/UI 重放？→ log-only `SessionEventMap` 事件（或实验期的 `plugin:*` 记录），payload 纯 JSON，需要时带稳定业务 id。
- 跨会话的业务数据/配置外状态？→ 存储域。
- 改了任何会话持久化类型（含共享引用类型、`MessageSourceMap`、`tool/result.meta` 之外的事件结构）？→ 跑 `verify-persistence-changes`，按 §5 记录。`tool/result.meta` 对核心不透明，但工具读回 `meta` 时要能容忍旧形状（presenter 软校验）。
- 测试：快照 fixture 使用 writer 格式的文件名与头；历史 fixture 保持原样；`SessionEventMap`/loop 变化需同时更新 SDK 两侧快照（TypeScript 与 Python）。

来源：[testing.md](../../DSH/docs/testing.md)、[subsystems/session.md](../../DSH/docs/subsystems/session.md)、[adding-a-tool.md](../../DSH/docs/cookbook/adding-a-tool.md)
