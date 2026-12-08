# 多机合一 开发记录

按日期追加：决定、踩坑、待办、试跑结果。通用的经验整理进 `docs/plugin-rules.md`。

## 2026-12-05

- `dshw new` 生成骨架（按 DSH 0.2.1-rc.5，包：host tool client bundle）。
- 设置：沿用 owner 在 gold 分支确认过的工作间设置（DSH 0.2.1-rc.5、@api4ward、MIT），`workspace.env` 写 `CONFIGURED=yes`。
- G1/G2：第一版设计是 B 开监听 + SSH 隧道；owner 改为**中继**（可由某台 DSH 运行，也可独立部署公网）、**只给文件传输工具、不给运行命令的工具、执行交给 B 的 agent**、MVP 只做完整 owner 权限。设计见 DESIGN.md。
- 原型先验证了最险的一点：B 的整套 web 界面经两跳反向代理挂在 `/aio/m/<id>/` 下能完整工作（前端资源相对路径，API 按 `document.baseURI` 解析；B 进程内用 `ctx.connection.authenticatedUrl()` 换 cookie）。
- 踩坑：
  - `dshw` 只认 host/tool/client/bundle 四种包，独立中继是第五个包。不改工作间工具：中继作为 `aio` 的 devDependency 由 tsdown 内联进 Host 包；独立中继 tarball 由 `scripts/pack-relay.sh` 打（`dshw pack` 会清空 dist，之后要重跑它）。`dshw check` 的 vitest 路径前缀 `packages/experimental/aio` 恰好也覆盖 `aio-relay`。
  - schemastery 里没有默认值的嵌套对象（`tls: z.object({...})`）被当成必填，加载失败；改成两个有默认值的字符串字段 `tlsCertFile`/`tlsKeyFile`。
  - 0.2.1 的会话日志是 `session.v4.jsonl.zstd`（zstd 压缩），直接 grep 查不到泄漏；试跑脚本用 `zlib.zstdDecompressSync` 解开再查。
  - 重新添加已有机器时，旧实现先覆盖了好的 token 再握手，伪造的配对码会把已有连接弄坏；改为握手成功前什么都不写。
  - B 吊销后 A 只会超时：加了未认证的 `RESET` 帧（“我没有这个通道”），A 收到后重新握手一次；重新握手因配对已不存在而 MAC 失败 → `unauthorized`。中继能伪造 RESET，后果只是多握手一次。
  - 握手限速只对“未知配对 id”计数：错误 token 的一方在 HS2 就失败、不会发 HS3，B 无从得知；token 是 256 位随机数，离线猜不了。
  - `cd X && nohup cmd &` 会把整个 `&&` 列表放进后台子 shell，pid 记的是子 shell、并占住管道；改成 `cd X || exit; nohup cmd &`。
- 试跑（`scripts/instances.sh start embedded|standalone` + `scripts/trial.mjs`，A=:3111、B=:3112、中继 :7411，各自 `DSH_HOME` 在 `.dshw/run/aio-trial/<mode>/homes/`）：两种模式 14 项检查全部通过，截图 `assets/screenshots/e*.png`（B 的插件运行中继）、`s*.png`（独立中继进程，从 tarball `npm install` 后运行）。

## 2026-12-07

- 两台真机试跑准备：`scripts/pack-trial-kit.sh` 生成 `dist/trial-kit/`（发布形态的 4 个包 + 独立中继、`kit.sh`、`TRIAL.md`、SHA256SUMS）和 `dist/aio-trial-kit-0.1.0.tar.gz`，最后把 `dist/dsh-<ver>/` 恢复成 `--local` 包（instances.sh 要用）。
- 踩坑：
  - `--local` 包的 `file:` 是本机绝对路径；发布形态的 bundle 依赖 `0.1.0` 又不在 npm 上。pnpm 把 tarball 里相对的 `file:` 按 profile 目录解析，目录安装会变成 `link:`。所以 `kit.sh install` 在目标机器上把 bundle 的三个依赖改写成 kit 所在位置的绝对 `file:` 再 `npm pack`，再 `dsh plugin add`。
  - npm 11.20 默认不跑安装脚本（node-pty、koffi、dsh-subprocess-local、protobufjs），所以 DSH 运行时用 pnpm 安装，加 `allowBuilds`（同工作间根的 pnpm-workspace.yaml）。
  - 同一个中继可以用不同的 URL 写法连接（IP、主机名、publicUrl），但一个地址在中继上只能有一条连接。A 自己运行中继时，按 B 配对码里的写法再连一次会被 409 拒绝，A 永远连不上 B。修复：添加机器时如果已经有一条连到同一中继（访问密钥相同）的连接，就沿用那个 URL。用单测覆盖（`localhost` 对 `127.0.0.1`）。没覆盖的情况：先按一种写法添加机器，后来又把“外部中继”设成同一中继的另一种写法。
  - 内置中继的访问密钥以前只在凭据库里，B 要把 A 的中继设成“外部中继”时拿不到。现在页面上有 **显示访问密钥**（Remote `relayServerKey`）。
  - 跨机器用不了的配置：中继监听 127.0.0.1 时（或者外部中继地址写成 127.0.0.1），配对码里带的就是回环地址，别的机器拿到后会去连它自己。只适合单机试跑；TRIAL.md 要求填局域网 IP。B 的 web 界面只绑 127.0.0.1 没问题（转发走通道，不走网络）。
  - 填完“外部中继”后，状态要等下一次刷新（20 秒）才会从“正在连接”变成“已连接”。

## 2026-12-08

- 桌面版安装：`kit.sh install-desktop <名字> [<中继IP>]` / `desktop-config` / `uninstall-desktop`，只用 app 本身（Electron 的 `ELECTRON_RUN_AS_NODE=1` 跑 JS 改写 bundle 依赖，系统 tar 重新打包，app 内的 `runtime/cli/bin/dsh plugin --profile desktop add`）。已有命令行 dsh：`DSH_BIN`、`DSH_HOME`、`DSH_PROFILE`。
- 踩坑：
  - 桌面版 0.2.2-rc.5 的插件详情页对这个插件只有开关，没有设置表单（组件行的“配置”只给登记了配置视图的组件）。设置改写进 `$DSH_HOME/profiles/desktop/cordis.patch.yml`（profile 的用户补丁层，桌面版运行后会保留别人的条目）。
  - 桌面版运行中的判断：进程命令行以 `…/Contents/MacOS/DeepSeek Harness` 开头（主进程和 Host 子进程），排除 app 自己的 CLI（`dsh-desktop-host/lib/cli.js`）。profile 的 `lock` 文件只在启动准备期间存在，不能用来判断。
  - 试跑桌面版不碰 owner 的实例：`DSH_HOME=<.dshw 下> ".../MacOS/DeepSeek Harness" --user-data-dir=<.dshw 下>`，单实例锁跟着 userData 走。Host 把带 token 的地址打到 stdout，可以用 Playwright 直接操作。SIGTERM 能正常退出。
  - 但桌面版会在 `~/Documents/deepseek-harness/default-workspace` 建默认工作区（不看 `DSH_HOME`），试跑后要 rmdir；下次先在 profile 的补丁层设 `workspace-controller.documentsDirectory`。
  - 链接到 pnpm 生成的 `.bin/dsh` shim 不可靠（shim 按 `$0` 找路径），所以用 `DSH_BIN` 而不是让用户建符号链接。
- 本机验证（`.dshw/run/aio-desktop/`，只用 PATH=/usr/bin:/bin）：未初始化/运行中/找不到 app 都拒绝；安装后桌面版里插件“运行中”；B=桌面版（系统分配端口）经独立中继、以及桌面版自己按补丁运行中继（:7412、machineName 生效）两种方式，A（web dsh）配对、“在这里打开”显示 B 的界面；卸载后补丁项删除、桌面版正常启动、侧栏没有多机合一。已有命令行路径：`DSH_BIN` + 自己的 `DSH_HOME` 安装并启动成功。

- 试跑包按 owner 要求改成三种模式 × 三种环境：`kit.sh relay [--port N]`（只运行独立中继）、`server <名字> <局域网IP>`（DSH + 插件 + 内置中继）、`slaver <名字> <中继IP>`（DSH + 插件，连别处的中继）；环境自动选（桌面版 / 已有 dsh / 全新安装到 `runtime/`），`--env` 覆盖，选过的记在 `kit.state`，之后 `start`/`status`/`config`/`uninstall`/`doctor`/`collect` 不用再设环境变量。旧命令保留为别名。Windows 直接拒绝。
- 踩坑：
  - 独立中继只依赖 ws：打包时把 `ws-<ver>.tgz` 一起放进 `packages/`（进 SHA256SUMS），relay 模式只解 tar，不用 npm、不联网；有桌面版就用它的 Electron（`ELECTRON_RUN_AS_NODE=1`）跑，ESM 的 `bin.js` 没问题。
  - 桌面版“运行中”的判断原来匹配任何实例，owner 自己的桌面版开着时，隔离 home 的安装也被拒绝。改为只看 Host 进程（`…/dsh-desktop-host/lib/index.js`）参数里有没有本 home 的 `profiles/desktop`。`DSH_DESKTOP_HOME` 要先规范成绝对路径（不带 `..`），不然对不上。
  - DSH 根路径不带 token 返回 401：`status` 判断 DSH 在不在运行时，有响应就算。
  - 隔离桌面版不建 `~/Documents/...`：第一次打开前先建 `profiles/desktop/cordis.patch.yml`，写 `workspace-controller.documentsDirectory`，桌面版初始化时保留它。`DEEPSEEK_BASE_URL` 环境变量对桌面版的 Host 有效，可以接 mock LLM。
  - 桌面版的 app CLI 不能初始化 desktop profile（要求先打开一次 app）。
- 验证（`.dshw/run/kit-modes/`，`scripts/kit-pair.mjs`：B 连中继、配对、A“在这里打开”B、A 的 agent 用 `aio_write_file` 写 B 的文件；都在 127.0.0.1，因为本机防火墙开着，监听 0.0.0.0 会弹窗）：
  - relay：桌面版运行时、系统 node（macOS）；Linux 容器（node:24-bookworm-slim）里 0.0.0.0、`hostname -I` 取 IP、没有 curl 时用 node 检查。
  - 命令行 server（`DSH_BIN`）+ 全新安装 slaver；slaver 用 `config` 换到独立中继（桌面版运行时跑的）。
  - 桌面版 server + 桌面版 slaver（两个隔离实例）；桌面版 server + 命令行 slaver；命令行 server + 桌面版 slaver（`config` 改桌面版补丁）。
  - Linux 容器：全新安装 slaver + 独立中继，Mac 上的命令行 A 配对并写文件。
  - uninstall（三种环境和 relay）、旧别名、`--background`/`stop`、`collect` 的 secret 扫描、模拟 MINGW 的 Windows 拒绝。
  - 没测：真的两台机器（局域网 IP、防火墙弹窗）；Linux 上的 server 模式（和 macOS 命令行同一段代码）；x64。
