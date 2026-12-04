---
name: dsh-extension-points
description: Use when you need to know how DSH does something — which service, event, slot, registry or config a plugin should hook, how an existing package implements a pattern, or where a type is defined — before designing or coding a plugin.
---

# 查扩展点

按问题找，不要通读：

| 问题 | 先看 |
|:--|:--|
| 插件能挂哪些服务和事件 | `docs/dsh/cordis-framework.md` §9 |
| 某个服务谁提供、谁消费 | `DSH/docs/capability-seams.md` |
| 某个事件谁发、谁收、什么模式 | `DSH/docs/event-producer-consumer.md` |
| 某个包的配置项和 inject | `DSH/docs/config-catalog.md` |
| 内置工具 | `DSH/docs/tool-catalog.md` |
| 给模型加输入的方式 | `docs/dsh/agent-and-context.md` §5 |
| 持久化相关 | `DSH/docs/persistence-catalog.md`、`docs/dsh/sessions-and-persistence.md` |
| 客户端 slot | `docs/dsh/client-ui.md` §3；`./DSH` 里的 slot catalog |
| 某版本改了什么 | `./DSH/docs/upgrade-guide/` |

`bin/dshw docs <关键词>` 搜 `docs/` 和 `DSH/docs/`。代码层面以 `./DSH`（当前 `DSH_VERSION`）为准：`rg -n "on\('agent/pre-step'" DSH/packages`。`docs/dsh/` 按主干写，可能和当前版本不同，冲突时信 `./DSH`。

问题宽、要翻很多文件时，派 `dsh-explorer` 子代理（范围 `./DSH`），问题写具体，要它返回结论和 `文件:行号`。

结论写进 DESIGN.md 4.2。
