# DSH 参考（中文提炼）

这里是给插件开发用的中文提炼，每节末尾的「来源：」链到 `./DSH/docs/`，即当前 `DSH_VERSION` 的英文原文（`bin/dshw dsh fetch` 后才有）。

> **版本说明**：这些提炼最初按 DSH **主干**文档写成，部分内容（API、语言数量、测试辅助、升级指南条目）在较旧的 DSH 版本上并不成立，少数链接指向 GitHub 上的主干文档，说明当前版本没有这一页。冲突时以 `./DSH/docs` 和 `./DSH` 源码为准，并修正这里。
>
> **开发方式**：文中介绍的 out-of-tree（独立 npm 包、依赖已发布的 `@deepseek-ai/*`）是 DSH 官方描述的一种方式；**本工作间不用它构建**，而是把插件同步进 `./DSH` 按仓内包构建，打包时再改名（见 [../guide.md](../guide.md)）。

| 文件 | 什么时候读 |
|:--|:--|
| [plugin-basics.md](plugin-basics.md) | 写任何插件之前：插件形态、`name`/`inject`/`Config`/`apply`、effect 与清理、Config 规则、服务插件、三角色 seam |
| [cordis-framework.md](cordis-framework.md) | 生命周期与 fiber、事件分发模式（waterfall 必须 `next()`）、`cordis.yml` 行与 patch、`!!js`、**扩展点总表** |
| [tools.md](tools.md) | 给模型加工具：`defineTool`、schema DSL、规范值与 `render`、并发、策略钩子、PTC、UI 卡片、措辞 |
| [agent-and-context.md](agent-and-context.md) | 给模型加上下文：回合/step 挂点、四种输入方式、`MessageSourceMap`、Token 与 KV cache、LLM adapter |
| [sessions-and-persistence.md](sessions-and-persistence.md) | 新会话事件、持久化类型变更流程、存储域 |
| [remote-api.md](remote-api.md) | Host 服务给页面调用：`@Remote`、流、`RemoteError`、typert 生成 |
| [client-ui.md](client-ui.md) | 客户端页面：`dsh.client`、slots、设置卡、locale、样式、UI 评审 |
| [packaging-and-distribution.md](packaging-and-distribution.md) | bundle 与 profile、安装、层顺序、`engines.dsh`、依赖放置、git/npm/tarball、插件索引、in-repo 包清单 |
| [testing-and-quality.md](testing-and-quality.md) | 测试层级、防御性规则清单、cookbook 要点、跟踪上游破坏性变更、事故复盘教训 |
| [cli.md](cli.md) | `dsh` 启动参数、`dsh plugin`、`web`/`headless` |

搜索：`bin/dshw docs <关键词>` 同时搜这里和 `./DSH/docs/`。原文里的生成目录（按需查，不必通读）：`DSH/docs/capability-seams.md`（服务与提供方）、`event-producer-consumer.md`（事件）、`config-catalog.md`（各包配置与 inject）、`tool-catalog.md`（内置工具）、`persistence-catalog.md`、`upgrade-guide/`（各版本破坏性变更）。
