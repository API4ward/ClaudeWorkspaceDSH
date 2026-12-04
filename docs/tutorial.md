# 用 Claude Code 开发 DeepSeek Harness 插件：从一句话到上架插件市场

> 本文介绍 [DSHW](https://github.com/API4ward/ClaudeWorkspaceDSH)（ClaudeWorkspaceDSH），一个开源的 Claude Code 工作间。你用一句话描述想要的插件，Claude 在里面完成设计、实现、构建、测试、试跑和发布。文中以仓库自带的计算器插件为例，截图都来自真实运行。

![会话里的插件概念](https://raw.githubusercontent.com/API4ward/ClaudeWorkspaceDSH/main/docs/cheatsheet/1-session.png)

## 为什么需要它

DeepSeek Harness（DSH）是 DeepSeek 开源的 Agent 框架，主打“一切皆插件”：工具、页面、上下文、模型适配都由插件提供。写一个 DSH 插件不难，但写一个**能装、能用、能分发**的插件，会遇到几个坑：

- **npm 版 DSH 构建不了带页面的插件。** 页面 bundle 的构建预设、`@Remote` 用到的 Typert 生成器、测试辅助都只在 DSH 源码仓库里。
- **版本变化快。** DSH 还在预览阶段，不同版本之间包名、API、CSS 变量、支持的语言都会变。照着主干文档写的插件，在用户装的版本上可能启动不了。有些问题构建和测试都发现不了，比如引用了不存在的 CSS 变量，只有试跑时才看得出来。
- **概念多。** 一个完整插件通常拆成 host、tool、client、bundle 四个包，再加上服务、事件、slot、存储域、profile，新手很难一下理清。
- **让 AI 写插件容易“跑偏”。** 它会凭印象写 API，也可能顺手改到不该改的文件。

DSHW 把这些处理成一套固定流程，交给 Claude Code 执行。

## 它做了什么

| | |
|:--|:--|
| **按指定版本在 DSH 源码里构建** | 把你选的 DSH 版本下载到 `./DSH`，插件同步进去，用 DSH 自己的工具链构建、测试、lint，再打成你自己 npm scope 下的 tarball。`engines.dsh` 会限定能安装的 DSH 版本。 |
| **四个命令** | `/dshw-create <插件> <描述>`、`/dshw-resume <插件>`、`/dshw-build [run]`、`/dshw-help`。另有提案、实现、测试、试跑、发布、查扩展点等专题技能。 |
| **开发模式** | 一次只开发一个插件。钩子把 Claude 的编辑限制在这个插件的目录里，`./DSH` 任何时候都不允许手改。 |
| **试跑** | 用同版本的 npm dsh，在独立的 `DSH_HOME` 里安装 tarball 并启动，不影响你自己的 `~/.dsh`。 |
| **上架插件市场** | 导出一个发布仓库，生成 dsh-market 条目。每个包的 README 会带上 “Made with DSHW” 徽章。 |
| **知识** | DSH 文档的中文提炼、插件规则和踩坑记录、带标注截图的概念速查。 |

## 准备

需要：Claude Code、git、Node.js（`^22.19` 或 `>=24`）、pnpm、python3。

```sh
git clone https://github.com/API4ward/ClaudeWorkspaceDSH.git
cd ClaudeWorkspaceDSH
claude
```

## 第一步：/dshw-create

在 Claude Code 里输入：

```
/dshw-create calc 一个加减乘除计算器页面，agent 可以通过 @calc 读取和修改算式
```

第一次运行时，Claude 会先请你确认两项设置：

- **DSH 版本**：它会列出最近的几个 release 供你选，比如 `0.2.1-rc.5`。
- **包所有者**：npm scope（如 `@yourname`）、作者、仓库地址、许可证。

确认后，它会下载对应版本的 DSH 源码到 `./DSH`（约 200 MB），并安装同版本的 npm dsh 用于试跑。

接着 Claude 会根据描述决定需要哪几种包：

| 包 | 做什么 | 计算器里 |
|:--|:--|:--|
| host | 服务、状态、存储、`@Remote` 方法、上下文注入 | 保存算式和历史；`@calc` 时把算式注入给模型 |
| tool | 模型可以调用的工具 | `calc_read`、`calc_set_expression` |
| client | 页面、侧栏入口、`@` 菜单项 | 计算器页面 |
| bundle | 插件页上的开关 | “Calculator” 开关 |

然后它会生成骨架、进入开发模式，并写一份提案（DESIGN.md），说明问题、范围和包组合，等你确认范围后才往下设计和实现。

> 模板是按较新的 DSH 写的。如果你选的是旧版本，Claude 会先构建一次，把模板代码改成 `./DSH` 里实际存在的 API。比如 0.2.1 没有 `dsh-error` 包，`HarnessError` 要从 `dsh-llm` 导入。

## 第二步：/dshw-build

```
/dshw-build
```

这一步依次做：

1. 把 `plugins/calc/packages/*` 同步进 `./DSH`，并自动完成 tsconfig 和实验包名单的登记。
2. 在 `./DSH` 里运行 `build:artifacts`，生成页面 bundle 和 Typert 代码。
3. 运行 vitest 和 oxlint。计算器有 9 个测试文件、44 个测试。
4. 打包成 `@yourname/dsh-*` 的 tarball。

哪一步失败，Claude 就在插件目录里修，然后重新构建。第一次全量构建约 1.5 分钟，之后增量构建约 25 秒。

## 第三步：试跑

```
/dshw-build run
```

工作间会在独立的 `DSH_HOME` 里安装插件并启动 dsh，Claude 打开浏览器，按 DESIGN.md 里的验收标准逐条检查。

![计算器页面](https://raw.githubusercontent.com/API4ward/ClaudeWorkspaceDSH/main/docs/cheatsheet/3-page.png)

在对话里输入 `@ca`，会出现计算器的选项；选中后发送“把算式改成 (2+3)*7”，模型就会调用工具，页面随即显示 35，并标注 “Changed by the agent”。

![@ 菜单](https://raw.githubusercontent.com/API4ward/ClaudeWorkspaceDSH/main/docs/cheatsheet/2-mention.png)

> 没有 API key 也能试：DSH 自带一个模拟模型服务，可以脚本化地让模型调用某个工具。本文的截图就是这样拍的，方法见仓库里的 `docs/cheatsheet/capture.mjs`。

这次试跑还发现了一个真实的 bug：“=” 键是一整块黑，看不到等号。原因是插件用了一个 0.2.1 没有的 CSS 变量，浏览器不报错，构建和测试也都发现不了。Claude 改用 0.2.1 里有的变量，并把这条坑记进了插件规则。

## 第四步：上架插件市场

在插件页里，一个“已安装的插件”其实就是一个 bundle，下面带着 host、tool、client 三个组件：

![插件详情](https://raw.githubusercontent.com/API4ward/ClaudeWorkspaceDSH/main/docs/cheatsheet/5-plugin-detail.png)

要让别人能在 dsh-market（插件商店）里找到并安装你的插件，按 `dsh-plugin-publish` 技能的流程走：

1. `bin/dshw set calc DIST_REPO https://github.com/<你>/dsh-calc`，然后打包并发布到 npm。
2. `bin/dshw export calc`：导出发布仓库（默认在工作间内的 `.dshw/release/dsh-calc`），里面有打包后的各个包、带安装说明和 “Made with DSHW” 徽章的 README、LICENSE，以及商店用的截图清单。
3. 建仓库、加 `dsh-plugin` topic、发 GitHub Release 并附上 bundle 的 tarball。
4. `bin/dshw market calc`：按 awesome-dsh-plugin 的投稿规则生成条目 yml，然后提 PR。

发 npm、推送、开 PR 这些对外动作，Claude 每一步都会先问你。

## 第五步：/dshw-resume

下次回来继续开发：

```
/dshw-resume calc
```

Claude 会读插件的 DESIGN.md 和 NOTES.md，汇报上次做到哪、有哪些待办，然后再动手。

## 概念速查

不清楚 session、turn、slot、bundle、storage domain 分别是什么？仓库里的 [概念速查](https://github.com/API4ward/ClaudeWorkspaceDSH/blob/main/docs/cheatsheet.md) 用 5 张带标注的截图讲了一遍，每个概念都对应到计算器里的具体代码。

## 链接

- 仓库：https://github.com/API4ward/ClaudeWorkspaceDSH （MIT）
- DeepSeek Harness：https://github.com/deepseek-ai/deepseek-harness
- dsh-market 收录列表：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin

欢迎试用、提 issue，也欢迎用它做插件，然后发到插件市场。
