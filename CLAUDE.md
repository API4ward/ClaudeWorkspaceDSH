# ClaudeWorkspaceDSH

Claude 开发 DeepSeek Harness（DSH）插件的通用工作间。默认用中文回复。完整流程见 [docs/guide.md](docs/guide.md)。

## 开发模式

- 一次只开发一个 **working plugin**（`.dshw/working`，`bin/dshw current`）。每条用户消息前，钩子会告诉你它是谁、或者还没设置。
- **没有 working plugin** 时，用户要做插件相关的事，先提醒他用 `/create <plugin> <description>` 或 `/resume <plugin>` 进入开发模式。
- **进入开发模式后，代码只改 `plugins/<working>/`。** 工作间工具（`bin/`、`templates/`、`docs/`、`.claude/`）或别的插件要改，先问用户。钩子会拦截范围外的 Edit/Write；Bash 不拦截，自己遵守。
- **工作间设置未确认**（`bin/dshw config --check` 失败）时，开始初始化前先请用户设置 DSH 版本和包所有者（scope、author、仓库、license），见 `/create` 第 1 步。

## 构建

- **npm 版 DSH 不能用来构建插件**（页面 bundle、Typert、测试辅助都只在 DSH 源码里）。构建用下载到 **`./DSH`** 的 DSH 源码（`workspace.env` 的 `DSH_VERSION`，`bin/dshw dsh fetch`）。
- `./DSH` **不是我们的代码**：不手改；只有 `bin/dshw sync`（`/build` 的第一步）往里同步插件包并登记。还原：`bin/dshw dsh reset`。
- 插件源码按 DSH 仓库约定写：包名 `@deepseek-ai/dsh-<dir>`、`workspace:` 依赖、tsconfig 继承 `../../../tsconfig.base.json`。打包时 `bin/dshw-pack.py` 才改名为 `$PKG_SCOPE/dsh-<dir>`。
- 写代码时 `./DSH/AGENTS.md` 与 `./DSH/.agents/skills/` 的规则适用于插件包；API 以 `./DSH` 源码为准，不凭印象写。
- 试跑用工作间根安装的同版本 npm dsh（`node_modules/.bin/dsh`），每个插件独立 `DSH_HOME`（`~/.dsh-dev/homes/<name>`），不动 `~/.dsh`。

## 技能

| 用户命令 / 场景 | 技能 |
|:--|:--|
| `/create <plugin> <description>` | `create` |
| `/resume <plugin>` | `resume` |
| `/build [run]` | `build` |
| `/help [主题]` | `help` |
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
