---
name: dsh-plugin-implement
description: Use while writing a DSH plugin's code in plugins/<working>/packages — services, Config, model tools, context injection, events, Remote methods, client pages, locale, bundle patch and README — following docs/plugin-rules.md and the DSH source in ./DSH.
---

# 实现插件

**先读 `docs/plugin-rules.md`**，再按要写的东西读 `docs/dsh/`（索引 `docs/dsh/README.md`）。API 以 `./DSH`（当前 `DSH_VERSION` 的源码）为准：类型、扩展点和同类包都在那里核对，不凭印象写。`./DSH/AGENTS.md`、`./DSH/packages/AGENTS.md` 的规则适用于插件包。

只改 `plugins/<working>/`；`./DSH` 里的副本由 `/dshw-build` 同步，改了也会被覆盖。

## 顺序

1. **类型与 Config**：可调值全在 Config；错误码、对外类型（`src/types.ts` 只放类型）。
2. **服务 / 插件主体**：Service 类（default export）或函数插件（`name`/`inject`/`Config`/`apply`），二选一；所有注册经 `ctx.effect()` / `ctx.on()`。
3. **工具**（`docs/dsh/tools.md`）：`defineTool`，`output.schema` + `render`；措辞只写任务概念；`isConcurrencySafe` 如实写。
4. **模型上下文**（`docs/dsh/agent-and-context.md`）：section / context / pre-step 注入之一；自己的 `MessageSourceMap` kind；字节上限；外部数据标注。
5. **Remote 与页面**（`docs/dsh/remote-api.md`、`client-ui.md`）：`@Remote` 方法、`watch` 流（每次变化发完整快照）、`RemoteError` 代码表；页面组件、locale 字典（语言数量跟 `./DSH` 的 `LOCALE_IDS`）。UI 自查用 `./DSH/.agents/skills/dsh-client-ui-ux`。
6. **插件页与 README**：`locale/*.json` 的 `meta`；README 写安装、配置表、模型体验（看到什么 / Token / KV cache）、兼容性。
7. **bundle patch**：行有显式 `id`；默认配置写在行的 `config:` 里。

每完成一步跑一次 `/dshw-build`（只看测试：`bin/dshw sync && bin/dshw check`）。

## 参考实现

- 本工作间：`plugins/calc`（host + tool + client + bundle）。
- DSH 里的同类实现：派 `dsh-explorer`，或 `rg` 限定 `./DSH/packages/<group>`。
- 测试写法：`dsh-plugin-test`。

新踩的坑记 `plugins/<name>/NOTES.md`；通用的追加 `docs/plugin-rules.md` §8（工作间文件，改前问用户）。
