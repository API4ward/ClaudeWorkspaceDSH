---
name: dshw-create
description: Create a new DSH plugin in this workspace and enter development mode on it. Use when the user runs /dshw-create <plugin> <description> or asks to start a new DeepSeek Harness plugin. First makes sure the workspace settings (DSH version, package owner) are confirmed and ./DSH is downloaded.
argument-hint: <plugin> <description>
disable-model-invocation: true
---

# /dshw-create — 新建插件并进入开发模式

参数：`$ARGUMENTS`（第一个词是插件名，其余是描述）。缺名字或描述时先问用户。

## 1. 工作间设置（第一次时）

```sh
bin/dshw config --check || bin/dshw config
```

`--check` 失败（`CONFIGURED` 不是 `yes`）时**先停下来请用户设置**，不要替用户决定：

- **DSH 版本**：插件按哪个 DSH 版本构建。列出可选的：`git ls-remote --tags https://github.com/deepseek-ai/deepseek-harness.git 'dsh-v*' | sed 's#.*/dsh-v##' | sort -V | tail -8`，并说明用户自己装的 dsh 是什么版本（`dsh --version`，如果有）。`engines.dsh` 默认 `>=<版本> <下一个 minor>`。
- **包所有者**：npm scope（如 `@api4ward`，发布的包名是 `<scope>/dsh-<dir>`）、author、仓库地址（可空）、license（默认 MIT）。

用一次 AskUserQuestion 问（当前值作为第一个选项），然后：

```sh
bin/dshw init --dsh-version <V> --scope <@scope> --author "<A>" --repo "<URL>" --license <L>
```

它会写 `workspace.env`、按需下载 `./DSH`（`git clone --depth 1 --branch dsh-v<V>`，约 200 MB）并 `pnpm install`、安装同版本的 npm dsh 作为试跑运行时。`./DSH` 不是我们的代码，不手改。

设置已确认时只确认 `./DSH` 就绪：`bin/dshw dsh status`；版本不对就 `bin/dshw dsh fetch`。

## 2. 定包组合与标题

按描述判断需要哪些包（说明理由，一句话）：

| 包 | 什么时候要 |
|:--|:--|
| `host` | 服务、状态、存储、`@Remote` 方法、上下文注入、事件 |
| `tool` | 给模型的工具（与 Host 分开，部署可以不加载） |
| `client` | 侧栏页面、设置卡、`@` 菜单项 |
| `bundle` | 插件页开关（几乎总要） |

再拟英文标题（Sentence case）、中文标题、一句英文描述。名字用 kebab-case；`bin/dshw list` 查重。

## 3. 生成并进入开发模式

```sh
bin/dshw new <plugin> --kinds host,tool,client,bundle --title-en "<Title>" --title-zh "<标题>" --desc "<One sentence.>"
```

模板按较新的 DSH（main）写。`new` 会删掉 `./DSH` 里没有的依赖和 tsconfig 引用并打印 `!` 提示；用到它们的代码在首次 `bin/dshw build --no-pack` 时报错，按 `./DSH` 里同类包的写法改（例如 0.2.1：`HarnessError` 从 `@deepseek-ai/dsh-llm` 导入；工具测试用 `ctx.tools.execute`；见 `docs/plugin-rules.md` §8 “DSH 版本之间的差异”），直到骨架构建通过，再进入提案。

`new` 从 `templates/packages/` 生成 `plugins/<plugin>/packages/<dir>/`（DSH 仓库约定：包名 `@deepseek-ai/dsh-<dir>`、`workspace:` 依赖、语言取自 ./DSH），写 `plugin.env`、`DESIGN.md`、`NOTES.md`，并把它设为 **working plugin**（`.dshw/working`）。从此代码只改 `plugins/<plugin>/`（钩子会拦截别处的编辑）。

## 4. 提案（G1）

按 `dsh-plugin-propose` 技能填 DESIGN.md 第 1–2 节，向用户用三五行说明问题、范围、包组合，⏸ 等用户确认范围。之后设计（G2）、实现、`/dshw-build`。

最后告诉用户：已进入 `<plugin>` 的开发模式；下一步是确认范围，之后用 `/dshw-build` 构建；`/dshw-help` 查看完整流程。
