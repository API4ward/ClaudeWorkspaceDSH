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

## 2026-12-08（真机试跑反馈：每 60 秒断一次）

- 现象（owner 的报告：AWS 伦敦 Ubuntu x64 跑独立中继 + slaver，Mac 的命令行 slaver 经 Tailscale 连过去，走 DERP 转发 "qnap"）：Mac 那台在中继日志里每约 60 秒 `disconnected`、3–6 秒后又 `connected`，断开都在中继 30 秒检查的整点上（xx:xx:40.01）。
- 根因：中继的存活检查是“这一轮 ping 之前没收到上一轮的 pong 就 terminate”。ping 帧排在已经发给这台机器、还没发完的数据后面；慢链路上（DERP 几百 KB/s，A 在“在这里打开”加载 B 的界面，中继队列最多 8 MB）pong 要几十秒才回来，于是每轮都在第二次检查时被踢掉，重连后界面重新加载又被踢。被暂停读取的发送方（`hold()`，等慢的接收方排空）也收不到它的 pong，同样会被踢。空闲时不出现：同一条连接空闲 14 分钟没断，每 30 秒 2 字节 ping / 6 字节 pong。
- 本机复现：打包的旧中继 + 150 KB/s 的限速 TCP 代理，A 发 12 MB 给 B：B 的第一个 ping 在发出 31.5 秒后才到，中继在 59 秒时把 B 踢掉。
- 修复（中继）：收到 pong 或任何消息、发给它的数据在往外走（`bufferedAmount` 释放了，或 socket 还没交给内核的字节 `_handle.writeQueueSize` 在减少）、或者它正被暂停等别人排空，都算活着；连续两次检查都没有才断开，日志写明原因和断开时还排着多少数据。只看 `bufferedAmount` 不够：Node 一次 writev 一大批，慢链路上它几秒到几十秒才动一下。ping 本身的字节不算“在走”。
- 修复（客户端）：100 秒没收到中继的任何东西（ping 每 30 秒一次）就断开重连，状态里写 `nothing heard from the relay for N s`。中继悄悄消失（重启、换网络、睡眠）时以前会一直显示“已连接”。
- kit：
  - 报告里的 `dsh --version` 失败是旧包（1b56e6a，`start`/`relay`/`install-desktop` 那版；`DSH_BIN` 只在当次命令有效）：collect 时没设 `DSH_BIN` 就去找 `runtime/node_modules/.bin/dsh`。新包把 dsh 路径记在 `kit.state`；`runtime/` 里没有 `.bin/dsh` 时按包的 `bin` 写一个 `runtime/dsh` 来跑；collect 打印实际用的 dsh 和本 kit 启动的 dsh 进程。
  - DSH 打印的界面地址带 `?token=`，以前原样进了报告、扫描还说干净。collect 现在把要打包的文件复制到 `.report/` 里，替换掉 `?token=`、`aio_…` 配对 token 和 `aiorelay_…` 密钥，扫描的也是这些副本；本机日志不动。zstd 压缩的会话文件只扫描不改。
  - IP 列表带网卡和用途：Tailscale（100.64.0.0/10）、局域网/VPC、Docker/虚拟机网桥、代理 TUN（198.18.0.0/15）、link-local；`server`/`config` 选了网桥或代理地址会提示。
- 验证：
  - 中继单测：“慢链路上的接收方不被踢”（2 MB/s 限速代理、12 MB；把检查改回旧逻辑时接收方和被暂停的发送方都被踢）、“不回 pong 的机器两轮后被踢并写明原因”、Tailscale 地址（100.x）的监听和 URL 规则。aio 全部 33 个测试和 oxlint 通过。
  - 打包后的中继 + 150 KB/s 代理，持续推数据 370 秒（43 MB）不断；旧中继同样条件 59 秒就把接收方踢了。
  - 真 DSH（`.dshw/run/soak/`）：独立中继，B 直连，A 经限速代理连，A 反复“在这里打开”B。40 KB/s 下旧中继在加载 B 的界面时把 A 踢了；新中继 7 分钟 4 次加载（7 MB）没有断开。150 KB/s 下旧中继也没踢（加载被请求往返限住，平均只有 26 KB/s，队列不深），说明现场的链路比这更慢或更抖。
  - Linux x64（docker `--platform linux/amd64`，node 24.23、pnpm 11.28.5）：全新安装有 `runtime/node_modules/.bin/dsh`，`start`、`collect`（token 已替换）正常。容器里没有 `ip` 命令时 IP 列表退回 `hostname -I`（没有网卡名）；`ip -4 -o addr` 的解析用 AWS 那台的网卡（ens5、docker0、br-*、tailscale0）伪造输出验证。容器里没法建 tailscale0，所以中继监听 100.x 只靠单测和现场日志（现场 AWS 的中继就监听在 100.82.2.33）。
  - 没测：真的 DERP 链路；桌面版那一侧（这次 Mac 一侧是命令行 slaver，`.dshw/run/live`）。

## 2026-12-08（两台真机调试环境，真 DERP 链路验证）

- 调试环境：`scripts/remote.sh`（部署到远端、tmux 窗口里启停、看日志/断开统计、自动重连的 ssh 隧道、两边 collect、本机桌面版的退出/安装/打开）和 `scripts/remote-trial.mjs`（Playwright 同时操作两边：配对、互相“在这里打开”、文件工具、问对方 agent、浸泡），说明在 `DEBUG.md`。拓扑按 owner 的要求：aws-london 的 `~/aio-trial/trial-kit` 跑独立中继（:7400，沿用旧 kit 的密钥）+ server（内置中继 :7401），在 tmux 会话 `dsh` 的 `relay`/`web` 窗口；Mac 是 owner 的桌面版（0.2.2-rc.5）里的 slaver，外部中继填 :7400。旧 kit 改名为 `~/aio-trial/trial-kit.old-20261208`，原来的 `run-web.sh`（owner 自己 `~/.dsh` 的 dsh web）停了没删。
- kit 的修复：
  - 新包解压到旧文件夹上不会换掉已装的插件和中继：插件版本号一样（0.1.0），`plugin_current` 只看 bundle 路径，中继只看 `relay-run/version`。现在按 `SHA256SUMS` 的 cksum 记一个戳（`local/stamp`、`relay-run/version`），不一致就先 `plugin remove` 再装、重新解出中继；`home/`、`relay.key`、配对都留着。TRIAL.md 的“换新版试跑包”改成直接覆盖解压。
  - `--public-url URL`（server/slaver/config/start，记进 `kit.state`）：远端只能经 `tailscale serve` 打开界面时，传给 dsh 的 `--public-url` 和 `--trusted-host`。
  - `NODE`/`PNPM`：指定 node 和 pnpm（`.mjs` 用 NODE 运行），放到 PATH 最前面，记进 `kit.state`。
  - `pack-trial-kit.sh` 用 `tar --no-xattrs`：macOS 的 tar 带上 `com.apple.provenance`，Linux 解压时每个文件一条警告。
- 踩坑（调试工具）：
  - DSH 自带的 `llm-mock-server` 按请求顺序出脚本，DSH 的会话标题请求（没有 tools）先到，把工具调用吃掉了，主请求拿到的是结束语。改成脚本里自己的 Messages API mock：没 tools 的回标题，带工具结果的回结束语，其余回工具调用。
  - ssh 配置里 `ControlMaster auto`：`ssh -N -L` 会把转发挂到已有的主连接上然后退出，转发一直留着（`ssh -O cancel -L ...` 清掉）。隧道用 `ControlMaster=no`。
  - 隧道在链路忙时（Mac 正经 DERP 收发界面）ssh 到 EC2 的连接 90 秒没响应被 ServerAlive 断掉，远端界面“重新连接中”，看起来像 aws-london 打不开 Mac 的界面。隧道改成自动重连的循环。
  - `Network.setCacheDisabled` 之后第二次起“在这里打开”几乎全从浏览器缓存来（两次加载经链路不到 1 MB）；每次加载前 `Network.clearBrowserCache`，每次都是完整的 5.6 MB / 2.9 MB。
  - 没有模型 key 的 DSH 首页弹“开始使用”对话框，挡住侧栏；脚本按 Escape。
  - 工作间根的 npm dsh 在桌面版运行时的 node 24.21 下启动失败（找不到 `node-addon-require-builtin` 的预编译包），命令行彩排用系统 node。
  - 桌面版的 slaver 安装时 pnpm 顺手删掉了 desktop profile 里一个孤立的依赖 `aio-trial-kit-0.1.0.tar.gz 0.0.0`（之前有人把整个 kit 压缩包当插件加过）。
- 验证（真链路：Mac “mini” ↔ aws-london 走 Tailscale DERP “qnap”，全程没有直连）：
  - 命令行彩排（Mac 一侧隔离 home + mock 模型）：配对、互相打开、两个方向各 7 项（list/read/write/upload/download/工作区外被拒/ask_agent）全部通过，每项 2–7 秒。
  - 桌面版：配对（两边各 2 秒）；Mac 打开 aws-london 83 秒、aws-london 打开 Mac 25 秒；aws-london（mock）对 Mac 的 7 项全部通过（ask_agent 由桌面版 owner 配置的真模型回答）；桌面版的真模型按中文提示调用 `aio_ask_agent` 问 aws-london 的 agent、用 `aio_write_file` 在 aws-london 写文件，都通过。
  - 浸泡 20.1 分钟（09:05–09:25 UTC）：19 次完整加载（Mac→aws-london 10 次 39–83 秒，平均 65 秒，每次收 5.6 MB；aws-london→Mac 9 次 12–24 秒，平均 19 秒，每次发 2.9 MB），共经链路 87 MB；38 次检查两边都“已连接”、对方都在线；中继日志这段时间没有断开。桌面版在独立中继上的连接从 08:58:05 起一直没断（那次断开是脚本每次都重新保存外部中继造成的，已改）。旧中继在同一条链路上每 60 秒左右断一次。
  - 两边 `collect` 的 secret 扫描都干净。
- 没测：内置中继（:7401）不写连接/断开日志，Mac 作为 A 经它连 aws-london 的那条连接只能从界面状态看（一直在线）；桌面版那一侧作为 A 用 mock 跑全部 7 项（它用 owner 的真模型，只跑了 ask 和 write）。
