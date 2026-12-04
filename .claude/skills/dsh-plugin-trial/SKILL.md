---
name: dsh-plugin-trial
description: Use to run the working DSH plugin for real — dshw run installs the built bundle tarball into an isolated DSH_HOME with the same-version npm dsh and starts the web profile — then verify in the browser that it is Running and walk the acceptance criteria.
---

# 真实试跑

1. 先 `/dshw-build`（要有 `plugins/<w>/dist/dsh-<版本>/` 的 tarball）。
2. 启动：`bin/dshw run`。
   - 用工作间根装的 npm dsh（版本 = `DSH_VERSION`），`DSH_HOME=.dshw/run/homes/<w>`（仓库内），每次重新安装 bundle tarball；默认 Workspace 也建在这个 home 里（`--patch .dshw/run/<w>.patch.yml`）；不碰 `~/.dsh` 和 `~/Documents`。
   - 模型 key 在这个 home 的设置里配（或环境变量 `DEEPSEEK_API_KEY`）。
   - 存储格式改过而 home 里有旧数据时，dsh 会因 schema 不符拒绝启动：把旧 home 改名留存（不要删），再 run。
3. 打开打印的带 token 的地址（内置浏览器 `mcp__Claude_Browser__*`）。首次有 Preview Notice，点 Continue。
4. **插件页确认 Running**：Plugins → Installed plugins → 点开插件 → Components 显示 `N total · N running`。不是 Running = 缺 inject 的提供方，回去查 `inject`。
5. 按 DESIGN.md 第 7 节逐条验收：页面、`@` 菜单、让 agent 用工具、改配置、错误路径。
6. 结果和问题记 NOTES.md；问题回到 `/dshw-build`。
7. 收尾：`bin/dshw stop`（除非用户要留着看）。`bin/dshw logs` 看日志。停了以后可 `bin/dshw clean` 清空 `.dshw/tmp`。

端口冲突改 `plugin.env` 的 `PORT`；对外访问（如 tailnet）改 `workspace.local.env` 的 `RUN_HOST`。
