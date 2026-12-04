# DSH 插件开发速查（cheat sheet）

用截图认识 DSH 插件开发的基本概念。截图来自本工作间的示例插件 calc（DSH 0.2.1-rc.5），每个框标出一个概念。

**框的颜色表示归属**：

| 颜色 | 归属 | 在 calc 里 |
|:--|:--|:--|
| 🟧 橙 | **host** 包：服务、状态、存储、`@Remote` 方法、上下文注入 | `packages/calc` |
| 🟩 绿 | **tool** 包：给模型调用的工具 | `packages/tool-calc` |
| 🟦 蓝 | **client** 包：页面、侧栏、`@` 菜单项 | `packages/client-calc` |
| 🟪 紫 | **bundle** 包：插件页上的那一行和总开关 | `packages/calc-bundle` |
| ⬛ 灰虚线 | DSH 自带，插件只是用到或扩展它 | — |

下面路径都相对于 `plugins/calc/packages/`。

## 1. 会话

![会话界面](cheatsheet/1-session.png)

| # | 概念 | 说明 | 插件怎么接入 |
|:--|:--|:--|:--|
| 1 | 全局面板列表 | 侧栏上方的固定入口。 | client 往 `sidebar.panellist` slot 注册一行（见 2） |
| 2 | 插件页面入口 | calc 加的“Calculator”。 | `client-calc/src/client/index.ts`：`ctx.slots.register({ name: 'sidebar.panellist', … })` |
| 3 | 工作区与会话 | 工作区是一个目录；会话（session）是在其中的一次对话，带完整的事件日志。 | 插件一般不改这里 |
| 4 | **会话（session）** | Chat 是给人看的视图；Trajectory 是模型实际看到的输入与输出。 | 插件往会话里写的东西（注入的消息、工具结果）都会持久化进会话日志 |
| 5 | 用户消息 + `@calc` 上下文 | 消息里引用了 `@calc`；发送时 host 在 `agent/pre-step` 里把当前算式作为一条 calc 消息注入给模型。 | `calc/src/index.ts`：`ctx.on('agent/pre-step', …)`；消息来源类型 `MessageSourceMap['calc']`（`form: 'snapshot'`） |
| 6 | 回合（turn）与 step | 用户发一条消息就是一个回合；模型每请求一次是一个 step（这里先调用工具、再回复，共 2 步）。 | 事件挂点：`agent/pre-step` 等，见 [dsh/agent-and-context.md](dsh/agent-and-context.md) |
| 7 | **工具调用（tool）** | 模型调用了 `calc_set_expression`，参数 `(2+3)*7`。 | `tool-calc/src/index.ts`：`ctx.tools.register(defineTool({ name: 'calc_set_expression', … }))` |
| 8 | 模型回复 | 模型根据工具结果写的回答。 | — |
| 9 | 输入框 | `@` 引用文件、会话和插件提供的上下文源；`/` 运行命令。 | client 注册 mention source（见第 2 节） |
| 10 | 权限模式 | 决定工具调用是否需要用户审批。 | 插件的工具同样受它约束；工具还要声明能否并发执行（`isConcurrencySafe`），见 [dsh/tools.md](dsh/tools.md) |
| 11 | 模型 | 由 LLM adapter 插件提供。 | 一般插件不用管 |
| 12 | 用量 | 回合与 step 数、token、KV cache 命中率、上下文占用。 | 注入的上下文越稳定（放在前面、不常变），cache 命中越高；见 [dsh/agent-and-context.md](dsh/agent-and-context.md) |

## 2. `@` 菜单

![@ 菜单](cheatsheet/2-mention.png)

| # | 概念 | 说明 | 插件怎么接入 |
|:--|:--|:--|:--|
| 1 | `@` 菜单项（mention source） | 输入 `@ca` 时出现的 Calculator 行。 | `client-calc/src/client/mention-source.ts`；在 `index.ts` 用 `inputTriggers.registerSource(…)` 注册 |
| 2 | 插入与注入 | 选中后输入框里插入 `@calc`；发送后由 host 判断消息里有 `@calc`，再注入算式。client 只负责“让用户能选”，**给模型看什么由 host 决定**。 | `calc/src/mention.ts` |

## 3. 插件页面

![计算器页面](cheatsheet/3-page.png)

| # | 概念 | 说明 | 插件怎么接入 |
|:--|:--|:--|:--|
| 1 | 侧栏入口 | 同第 1 节的 2。 | `sidebar.panellist` slot |
| 2 | **插件页面** | 主区域里的整页 React 组件。 | `ctx.slots.register({ name: 'main', key: … }, CalcPage)` |
| 3 | 页面状态来自 host | 页面不自己存数据，而是订阅 host 服务的流；agent 改了算式，页面立刻显示“Changed by the agent”。 | host：`calc/src/index.ts` 的 `@Remote({ mode: 'stream' })` 方法；client：`client-calc/src/client/source.ts` |
| 4 | 页面操作调用 host | 按键会调用 host 的 `@Remote` 方法。参数和返回值的类型由 Typert 在构建时生成，页面和服务共用。 | [dsh/remote-api.md](dsh/remote-api.md) |
| 5 | **存储域（storage domain）** | 算式和历史由 host 持久化，重启后仍在。改了存储字段要升 domain version 并写迁移，否则 dsh 启动时报错。 | `calc/src/storage.ts`：`defineDomain({ name: 'calc', … })`；服务里 `ctx.storageDomain.open(…)` |

## 4. 插件页

![插件页](cheatsheet/4-plugins.png)

| # | 概念 | 说明 | 插件怎么接入 |
|:--|:--|:--|:--|
| 1 | 安装插件 | 从 tarball、npm 或 git 安装。 | 本工作间的产物：`plugins/<name>/dist/dsh-<版本>/*.tgz`；用户的 dsh 版本要在 `engines.dsh` 范围内 |
| 2 | **设置卡（Config）** | 插件的可调参数。`Config` schema 里标为 `.volatile()` 的字段会出现在设置表单里，可以在线修改；也可以用 `settings.section` 等 slot 自己画设置页。 | calc 的 `Config`（`historyLimit`、`maxExpressionLength`、`precision`，在 `calc/src/index.ts`）没有标 volatile，所以没有设置卡，只能在 profile 里改；见 [dsh/client-ui.md](dsh/client-ui.md) 第 5 节 |
| 3 | 实验插件 | DSH 自带的 experimental 组插件，默认关闭。本工作间把插件放在 experimental 组里构建。 | `workspace.env` 的 `DEFAULT_GROUP` |
| 4 | **已安装的插件 = 一个 bundle** | 用户看到的“一个插件”其实是一个 bundle 包，开关它就会一起加载或卸载下面的各个组件。 | `calc-bundle/cordis.patch.yml` 列出要插入的 `calc`、`tool-calc`、`client-calc` |

## 5. 插件详情：bundle 和它的组件

![插件详情](cheatsheet/5-plugin-detail.png)

| # | 概念 | 说明 | 插件怎么接入 |
|:--|:--|:--|:--|
| 1 | bundle 信息 | 名称、版本、包名、描述，都来自 bundle 的 `package.json` 和 locale。 | 打包时包名改成 `$PKG_SCOPE/dsh-*`（这里是 `@api4ward/dsh-calc-bundle`） |
| 2 | 卸载与总开关 | 关闭总开关，三个组件就会一起卸载：页面、`@calc` 和工具都会消失。 | 每个组件把注册放在 `ctx.effect` 或 `scope.effect` 里，卸载时自动撤销 |
| 3 | host 组件 | 一个 Cordis 插件：声明 `name`、`inject`（依赖的服务）和 `Config`，在 `apply` 或构造函数里注册。 | `calc`：`CalcService`，`static inject = ['storageDomain']` |
| 4 | tool 组件 | 单独一个包，部署时可以不加载。 | `tool-calc`：`inject = ['tools', 'calc']`，依赖 host 提供的 `calc` 服务 |
| 5 | client 组件 | 在浏览器里运行，`package.json` 里有 `dsh.client`。 | `client-calc`：`inject = ['remote', 'slots', 'locale']` |

## 截图里看不到的概念

| 概念 | 一句话 | 去哪看 |
|:--|:--|:--|
| Cordis | DSH 的插件框架：每个插件拿到一个 `ctx`，通过它注册、注入服务、监听事件，卸载时自动清理。 | [dsh/plugin-basics.md](dsh/plugin-basics.md)、[dsh/cordis-framework.md](dsh/cordis-framework.md) |
| 服务与 `inject` | 插件提供服务（如 `calc`），别的插件通过 `inject` 声明依赖；依赖没就绪时插件就不会启动。 | [dsh/cordis-framework.md](dsh/cordis-framework.md) 的扩展点总表 |
| 事件 | 如 `agent/pre-step`；waterfall 类型的监听器必须调用 `next()`。 | 同上 |
| slot | 页面上可以插入组件的位置：`main`、`sidebar.panellist`、设置卡等。 | [dsh/client-ui.md](dsh/client-ui.md) |
| profile 与 bundle | profile（如 `web`）是一组 bundle；安装插件就是把 bundle 加进 profile。 | [dsh/packaging-and-distribution.md](dsh/packaging-and-distribution.md) |
| locale | 每个包有 `locale/<语言>.json`；0.2.1 只有 zh 和 en。 | [plugin-rules.md](plugin-rules.md) |

## 重新生成截图

DSH 升级或插件界面改了以后，可以用 DSH 自带的模拟模型（不需要 API key）重拍。具体命令写在 [cheatsheet/capture.mjs](cheatsheet/capture.mjs) 开头：先启动 `mock:llm`，再用 `DEEPSEEK_BASE_URL` 指向它运行 `bin/dshw run calc`，最后执行 `node docs/cheatsheet/capture.mjs <地址>`。
