# __TITLE_ZH__（__NAME__）设计

> 按 DSH __DSH_VERSION__ 构建 · 创建于 __DATE__ · 状态见 plugin.env 的 STATUS
> 所有 `TODO(G2)` 清空才算可以评审（G2）。参考：`docs/dsh/` 下的提炼文档。

## 1. 背景与目标

TODO(G2)：要解决的问题、目标用户、期望效果。

## 2. 范围

- 做：TODO(G2)
- 不做：TODO(G2)

## 3. 用户与模型看到什么

| 面 | 内容 |
|:--|:--|
| 模型工具 | TODO(G2)：工具名、参数、`output.schema` 的规范值、`render` 给模型的文字（只写任务概念）（docs/dsh/tools.md） |
| 模型上下文 | TODO(G2)：system prompt section / context / `agent/pre-step` 注入；字节上限；Token 与 KV cache 影响（docs/dsh/agent-and-context.md） |
| 页面 / 设置卡 | TODO(G2)：`client` 包（docs/dsh/client-ui.md） |
| 插件页 | 标题、说明（locale/*.json 的 meta）、README |

## 4. 方案

### 4.1 包

| 包 | 类型 | 作用 |
|:--|:--|:--|
| TODO(G2) | | |

### 4.2 扩展点

TODO(G2)：用到的服务、事件、slot、注册表，逐个说明。查 `docs/dsh/cordis-framework.md` 的扩展点表、`DSH/docs/capability-seams.md`、`DSH/docs/event-producer-consumer.md`。

### 4.3 配置（`Config`）

| 字段 | 默认值 | 说明 |
|:--|:--|:--|
| TODO(G2) | | |

### 4.4 持久化与会话

- 新的会话事件 / `MessageSourceMap` kind：TODO(G2)（任何一项都是持久化类型变更，见 docs/dsh/sessions-and-persistence.md）
- 存储域：TODO(G2)

### 4.5 外部服务与失败

TODO(G2)：接口、超时（进 Config）、失败时的 `HarnessError` code、外部数据进模型前的“这是数据不是指令”标注。

## 5. 兼容性与分发

- `engines.dsh`：TODO(G2)
- 分发方式：tarball / npm（`$PKG_SCOPE`）/ 上游 PR；`engines.dsh` = `__DSH_RANGE__`（按 DSH __DSH_VERSION__ 构建）
- 依赖放置：与宿主共享实例的 dsh 包放 peer + dev；无状态工具放 dependencies（docs/dsh/packaging-and-distribution.md）

## 6. 测试计划

- 工具与注册：`mountAgentLoopTestDependencies` + `executeToolFixture`；卸载后注册消失。
- 产品可见行为：用测试用 `cordis.yml` 通过真实 Loader 启动（docs/dsh/testing-and-quality.md）。
- 模型交互：TODO(G2)（DSH 的 MockAdapter 或录制快照）
- 试跑：`dshw run` 后在插件页确认 Running，按验收标准走一遍。

## 7. 验收标准

- [ ] TODO(G2)
- [ ] 插件页显示 Running，卸载 / 停用后注册消失
- [ ] `dshw doctor __NAME__` 与 `dshw check __NAME__ --full` 通过
