# ClaudeWorkspaceDSH

Claude 开发 DeepSeek Harness（DSH）插件的通用工作间。默认用中文回复。完整流程见 [docs/guide.md](docs/guide.md)。

## 范围

- 本仓库**只用来构建 DSH 插件**，和其他项目无关。与插件无关的请求，提醒用户换到对应项目。
- **只读写本仓库**。构建产物、缓存、临时文件、试跑的 `DSH_HOME` 都在仓库内（`.dshw/`、`plugins/*/dist/`，已 gitignore）。不读写别的项目或兄弟目录（如 `../dsh-<name>`），不改 `~/.dsh`、`~/.claude` 的全局设置、shell 配置、git 全局配置，不全局安装任何东西。钩子会拦截仓库外的 Edit/Write（只放行 Claude 自己的 memory、plans、scratchpad）；Bash 不拦截，自己遵守。
- 仓库外的例外只有：pnpm 全局包缓存（pnpm 默认行为）、下载（DSH 源码、npm 包），以及**用户逐次确认**的对外动作（npm publish、`gh` 建仓库/推送/Release、向 awesome-dsh-plugin 提 PR、`dshw export --to` 仓库外目录）。

## 开发模式

- 一次只开发一个 **working plugin**（`.dshw/working`，`bin/dshw current`）。每条用户消息前，钩子会告诉你它是谁、或者还没设置。
- **没有 working plugin** 时，用户要做插件相关的事，先提醒他用 `/dshw-create <plugin> <description>` 或 `/dshw-resume <plugin>` 进入开发模式。
- **进入开发模式后，代码只改 `plugins/<working>/`。** 工作间工具（`bin/`、`templates/`、`docs/`、`.claude/`）或别的插件要改，先问用户。钩子会拦截范围外的 Edit/Write；Bash 不拦截，自己遵守。
- **工作间设置未确认**（`bin/dshw config --check` 失败）时，开始初始化前先请用户设置 DSH 版本和包所有者（scope、author、仓库、license），见 `/dshw-create` 第 1 步。

## 构建

- **npm 版 DSH 不能用来构建插件**（页面 bundle、Typert、测试辅助都只在 DSH 源码里）。构建用下载到 **`./DSH`** 的 DSH 源码（`workspace.env` 的 `DSH_VERSION`，`bin/dshw dsh fetch`）。
- `./DSH` **不是我们的代码**：不手改；只有 `bin/dshw sync`（`/dshw-build` 的第一步）往里同步插件包并登记。还原：`bin/dshw dsh reset`。
- 插件源码按 DSH 仓库约定写：包名 `@deepseek-ai/dsh-<dir>`、`workspace:` 依赖、tsconfig 继承 `../../../tsconfig.base.json`。打包时 `bin/dshw-pack.py` 才改名为 `$PKG_SCOPE/dsh-<dir>`。
- 写代码时 `./DSH/AGENTS.md` 与 `./DSH/.agents/skills/` 的规则适用于插件包；API 以 `./DSH` 源码为准，不凭印象写。
- 试跑用工作间根安装的同版本 npm dsh（`node_modules/.bin/dsh`），每个插件独立 `DSH_HOME`（`.dshw/run/homes/<name>`，在仓库内），不动 `~/.dsh`，也不在 `~/Documents` 建默认 Workspace。

## 技能

| 用户命令 / 场景 | 技能 |
|:--|:--|
| `/dshw-create <plugin> <description>` | `dshw-create` |
| `/dshw-resume <plugin>` | `dshw-resume` |
| `/dshw-build [run]` | `dshw-build` |
| `/dshw-help [主题]` | `dshw-help` |
| 提案、设计文档（G1/G2） | `dsh-plugin-propose` |
| 写代码 | `dsh-plugin-implement` |
| 测试 | `dsh-plugin-test` |
| 浏览器试跑验收 | `dsh-plugin-trial` |
| 分发 | `dsh-plugin-publish` |
| 查扩展点、参考实现 | `dsh-extension-points` |

## 约定

- 概念速查（带标注的截图）：`docs/cheatsheet.md`。
- 写代码前读 `docs/plugin-rules.md`，再按需读 `docs/dsh/`；英文原文以 `./DSH/docs/`（当前 `DSH_VERSION`）为准；`docs/dsh/` 按主干写，和 `./DSH` 冲突时信 `./DSH`。
- 关卡（G1 范围、G2 设计）和所有对外动作（npm publish、推送、开 PR）由用户决定，每次单独确认。
- 新踩的坑：插件相关的记 `plugins/<name>/NOTES.md`；通用的追加 `docs/plugin-rules.md` §8。
