# 使用指南

本工作间用来开发 DeepSeek Harness（DSH）插件：从一个想法到可安装的 tarball / npm 包。Claude 在这里一次只开发一个插件（**working plugin**）。

第一次接触 DSH 插件，先看 [cheatsheet.md](cheatsheet.md)：用带标注的截图讲会话、工具、`@` 引用、插件页面、存储、bundle 等概念分别是什么、对应哪个包。

## 一图看懂

```
workspace.env ── DSH_VERSION ──► ./DSH（下载的 DSH 源码，git tag dsh-v<版本>；不是我们的代码）
             └─ PKG_SCOPE 等 ─► 打包时的包名与 author/repository/license

plugins/<name>/packages/<dir>   插件源码（唯一手改的地方；DSH 仓库约定 @deepseek-ai/dsh-<dir>）
        │  /dshw-build：同步 + 自动登记
        ▼
./DSH/packages/<group>/<dir>    在 DSH 里 build:artifacts、vitest、oxlint（DSH 自己的工具链）
        │  打包：改名为 <scope>/dsh-<dir>，workspace: → npm 版本，写 engines.dsh
        ▼
plugins/<name>/dist/dsh-<版本>/*.tgz ──► 试跑：同版本 npm dsh + 隔离 DSH_HOME ──► 分发
```

**为什么在 ./DSH 里构建**：页面 bundle、Typert（`@Remote` 的生成代码）、测试辅助都依赖 DSH 仓库里的构建预设和源码，npm 版 DSH 没有完整发布这些，不能用来构建。`./DSH` 每次都是指定版本的干净 release，插件只是被同步进去；`bin/dshw dsh reset` 随时还原。

## 四个命令

| 命令 | 做什么 |
|:--|:--|
| `/dshw-create <plugin> <description>` | 第一次会先请你确认 **DSH 版本**和**包所有者**（scope、author、仓库、license），下载 `./DSH`；然后定包组合、生成 `plugins/<plugin>/`，进入开发模式，写提案（G1） |
| `/dshw-resume <plugin>` | 进入已有插件的开发模式，汇报状态、上次进展和下一步 |
| `/dshw-build [run]` | 同步进 `./DSH` → `build:artifacts` → 测试与 lint → 打包；失败就在插件目录里修；`run` 再试跑 |
| `/dshw-help [主题]` | 本指南 + 当前设置 |

没有 working plugin 时，Claude 会提醒你先 `/dshw-create` 或 `/dshw-resume`。进入开发模式后，Claude 只改 `plugins/<working>/`；改工作间工具或别的插件要先征得你同意（`bin/dshw leave` 退出开发模式）。这由 `.claude/settings.json` 里的钩子执行（`bin/dshw-hook.py`）。

## 一个插件的完整流程

1. **设置**（一次）：`/dshw-create` 会问；或直接 `bin/dshw init --dsh-version 0.2.1-rc.5 --scope @api4ward --author "…" --repo "…"`。换 DSH 版本也是这条命令，它会替换 `./DSH`。
2. **提案（G1）**：`/dshw-create` 生成骨架后填 DESIGN.md 第 1–2 节，你确认范围。
3. **设计（G2）**：查扩展点（`dsh-extension-points`），写满 DESIGN.md，你确认设计。
4. **实现**：`dsh-plugin-implement`；规则先看 [plugin-rules.md](plugin-rules.md)，API 对照 `./DSH` 里的源码和同类包。
5. **构建与测试**：`/dshw-build`，循环到全绿（`dsh-plugin-test`）。
6. **试跑**：`/dshw-build run` 或 `bin/dshw run`，浏览器里逐条勾 DESIGN.md 第 7 节（`dsh-plugin-trial`）。
7. **分发**：`dsh-plugin-publish`。渠道有 tarball、npm、**dsh-market**（插件商店）和向 DSH 上游提 PR。上架 dsh-market 的流程：发 npm → `bin/dshw export` 导出发布仓库 → 建仓库、发 Release → `bin/dshw market` 生成条目 → 向 awesome-dsh-plugin 提 PR。npm 发布、推送、开 PR 等对外动作每次都先问你。

   发出去的每个包 README 标题下会带一个 “Made with DSHW” 徽章，链接到本工作间（`workspace.env` 的 `DSHW_CREDIT_URL`，设为空可关闭）。

## 包组合

| 包（目录） | 作用 |
|:--|:--|
| `host`（`<name>`） | 服务、状态、存储、`@Remote` 方法、上下文注入、事件 |
| `tool`（`tool-<name>`） | 模型工具，可单独不加载 |
| `client`（`client-<name>`） | 页面、侧栏、设置卡、`@` 菜单项 |
| `bundle`（`<name>-bundle`） | 插件页开关，按 `cordis.patch.yml` 插入以上各行 |

参考实现：`plugins/calc`（四种都有）。

## 文件在哪

```
workspace.env           DSH 版本、包所有者、试跑设置（本机覆盖：workspace.local.env）
DSH/                    下载的 DSH 源码（.gitignore；bin/dshw dsh fetch|status|reset）
plugins/<name>/         plugin.env、DESIGN.md、NOTES.md、packages/、dist/dsh-<版本>/；发布素材 assets/（截图、图标，提交）、market/（dsh-market 条目，`dshw market` 生成，gitignore）
bin/dshw                流水线 CLI（bin/dshw help）；dshw-sync.py、dshw-pack.py、dshw-hook.py
templates/packages/     新插件各类包的骨架；templates/DESIGN.md、NOTES.md
docs/cheatsheet.md      概念速查：带标注的截图（cheatsheet/ 里是图和重拍脚本）
docs/plugin-rules.md    规则速查 + 踩过的坑
docs/dsh/               DSH 文档中文提炼（按主干写；原文以 DSH/docs/ 为准）
.claude/skills/         create、resume、build、help，以及 dsh-* 专题技能
.claude/settings.json   working plugin 钩子
```

## dshw 速查

```sh
bin/dshw config                 # 设置与状态
bin/dshw dsh status|fetch|reset # ./DSH
bin/dshw list | status | use <name> | leave
bin/dshw build [--no-test] [--no-pack]
bin/dshw sync && bin/dshw check [--full]   # 只同步并测试
bin/dshw doctor                 # 包名、语言文件、登记
bin/dshw pack [--local] [--version X]
bin/dshw export [--to <dir>]    # 发布仓库（上架 dsh-market 用；默认 .dshw/release/<repo>）
bin/dshw market                 # 生成 dsh-market 条目
bin/dshw run | stop | logs
bin/dshw clean                  # 清空 .dshw/tmp（临时文件、node 编译缓存）；有试跑在运行时拒绝
```

## 版本与兼容

- 插件按 `DSH_VERSION` 构建；`engines.dsh` 写 `DSH_RANGE`（默认到下一个 minor 之前）。用户的 dsh 不在范围内会拒绝安装。
- 换版本：`bin/dshw init --dsh-version <新版本>` → `/dshw-build`。不同版本的 API、语言数量、测试辅助可能不同，差异记在插件 NOTES.md。
- 产物按版本分目录：`plugins/<name>/dist/dsh-<版本>/`。
- 新插件模板按较新的 DSH 写：`/dshw-create` 在旧版本上生成骨架后会先构建一次，把模板代码改到 `./DSH` 的 API 上。
