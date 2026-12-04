# DSH CLI 速查（插件作者视角）

只列 `cli-help.md`（由 `scripts/gen-cli-help.ts` 生成）和相关文档中确实存在的命令与 flag。源码 checkout 中把 `dsh` 换成 `pnpm dsh`（在仓库根运行）。

## 1. 启动器 `dsh`

用法：`dsh [--profile] <name> [options] [app-args...]`；`dsh plugin --profile <name> <pnpm-args...>`。

| flag | 说明 |
|---|---|
| `--profile <name>` | 启动 `$DSH_HOME/profiles/<name>`；`dsh web` 等同 `dsh --profile web` |
| `--from-default-profile <name>` | 用内置 profile 模板的新副本替换（或创建）一个自定义 profile，再启动（如 `dsh rescue --from-default-profile web`）；会覆盖已有自定义 profile |
| `--patch <path>` | 在 profile 层之后追加一个 patch-list overlay，可重复，按 argv 顺序生效；本地开发未打包插件时用它加载相对路径插件 |
| `--dump-config` | 打印合成后的 profile 树并退出；验证 bundle 层是否生效（出现 `# == <包名>` 层） |
| `--dump-config-schema` | 不挂载，打印 profile 条目与 patch 的 JSON Schema |
| `--dump-default-config` | 打印不含用户层和 `--patch` overlay 的 profile 树并退出（看 bundle 默认值） |
| `-V, --version` | 输出版本号（对照插件的 `engines.dsh`） |
| `[app-args...]` | launcher flag 之后的参数原样交给 profile 的 app（如 `dsh tui --resume <session>`）；不是 patch 层；surface bundle 用 `cmdlineArgs` + `parseCmdline` 解析 |
| `dsh --profile <name> --help` | 查看该 profile app 自己的 flag |

层顺序：bundles（`dsh-base` 先）→ profile `cordis.patch.yml` → `$DSH_HOME/cordis.patch.yml` → 各 `--patch`。

来源：[cli-help.md](../../DSH/docs/cli-help.md)、[publish.md](../../DSH/docs/user/develop/basic/publish.md)

## 2. `dsh plugin`

用法：`dsh plugin --profile <name> <pnpm-args...>`——在 profile 目录中把剩余参数原样转发给 pnpm；profile 首次使用时初始化（以 `@deepseek-ai/dsh-base` 为首个 bundle）。

| 命令 | 说明 |
|---|---|
| `dsh plugin --profile p add ./dir` | 链接本地 checkout（out-of-tree 开发主路径）；声明了 `dsh.bundle` 的包自动追加到 `dsh.profile.bundles` |
| `dsh plugin --profile p add <pkg>[@ver]` | 从 npm 装预构建包 |
| `dsh plugin --profile p add ./x-0.1.0.tgz` | 装 `pnpm pack` 产出的 tarball |
| `dsh plugin --profile p add github:you/repo#<sha>` | git 安装；需包有 `prepare` 且用户在 profile 的 `pnpm-workspace.yaml` 写 `allowBuilds: { <pkg>: true }` |
| `dsh plugin --profile p remove <pkg>` | 同时移除依赖与层 |
| `dsh plugin --profile p why <pkg>` | 等 pnpm 动词均可用 |
| `dsh plugin --profile p --help` | 打印 dsh plugin 自己的帮助 |

注意：`--profile` 只在转发参数**之前**被识别（pnpm 命令之后的一切原样给 pnpm）；profile 不自动装 peer，需一并 `add`；HMR profile 里对已安装包再 add 会 `already-installed`，先 remove。

来源：[cli-help.md](../../DSH/docs/cli-help.md)、[upgrade-guide/v0.2.1-alpha.1/plugin-option-placement](../../DSH/docs/upgrade-guide/v0.2.1-alpha.1/plugin-option-placement/guide.md)、[upgrade-guide/v0.2.1-alpha.2/plugin-install-over-installed](../../DSH/docs/upgrade-guide/v0.2.1-alpha.2/plugin-install-over-installed/guide.md)

## 3. `dsh web`（`dsh --profile web`）

| flag | 说明 |
|---|---|
| `--host <host>` | 绑定一个本地接口的具体 IPv4/IPv6 字面量；拒绝通配地址 |
| `--port <port>` | 监听端口；`0` 由系统挑空闲端口（每个插件试跑用独立端口） |
| `--no-open` | 不自动打开浏览器 |
| `--public-url <url>` | 在打印、打开、runtime-context、`DSH_WEB_URL` 中宣告该 HTTP(S) 根；**不授予信任** |
| `--trusted-host <authority...>` | `/api` 浏览器信任栅栏额外接受的 host 或 host:port，可重复（反向代理/远程访问需要） |
| `--tls-cert <file>` / `--tls-key <file>` | PEM 证书链与未加密私钥，必须成对 |

源码 checkout：`pnpm run dev:web --no-open --port 3081`（参数转给 `dsh web`；`--skip-build` 复用已有产物、`--no-serve` 只跑重建 watcher）；`pnpm run start:web` 用已构建产物启动。

来源：[cli-help.md](../../DSH/docs/cli-help.md)、[development.md](../../DSH/docs/development.md)

## 4. `dsh headless`（一次性任务，适合冒烟测试）

`dsh --profile headless [options] [task...]`：回答一个任务后退出，答案到 stdout、诊断到 stderr；`-` 从 stdin 读任务。

| flag | 说明 |
|---|---|
| `--json` | stdout 输出逐行 JSON 运行事件而非最终消息（便于断言） |
| `--session-id <id>` | 续接已持久化的 Session；未知 id 报错 |
| `--permission-mode <preset>` | 为本任务选择已配置的权限预设（续接时也生效） |
| `--approval-policy <policy>` | 选定预设后设置审批行为：`ask` 或 `never` |
| `--add-dir <path>` | workspace-write 下额外允许的物理绝对目录，可重复 |

来源：[cli-help.md](../../DSH/docs/cli-help.md)

## 5. 其他内置 profile

| 命令 | 说明 |
|---|---|
| `dsh --profile acp` | 通过 Agent Client Protocol stdio 服务自动化客户端，直到断开 |
| `dsh --profile sdk` | 通过 stdio JSON-RPC 服务 DeepSeek Harness SDK 客户端 |
| `dsh --profile sdk-minimal` | 同上，最小组合 |

均只有 `-h, --help`。

来源：[cli-help.md](../../DSH/docs/cli-help.md)

## 6. 源码 checkout 中常用的相关脚本

| 命令 | 说明 |
|---|---|
| `pnpm dsh --profile headless "..."` | 从源码运行 launcher（需先 `pnpm run build`，读仓库根 `.env`） |
| `pnpm run gen-cli-help` / `pnpm run verify-cli-help` | 改了 CLI 帮助后重新生成 / 检查 `cli-help.md` 新鲜度 |

来源：[cli-help.md](../../DSH/docs/cli-help.md)、[development.md](../../DSH/docs/development.md)
