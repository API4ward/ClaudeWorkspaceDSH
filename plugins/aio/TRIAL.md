# 多机合一：多台真机试跑

所有机器用同一个试跑包 `aio-trial-kit-0.1.0.tar.gz`（在 A 的 `plugins/aio/dist/`，由 `plugins/aio/scripts/pack-trial-kit.sh` 生成）。什么都没发布：插件的 4 个包、独立中继和它唯一的依赖 ws 都从包里装。只支持 **macOS 和 Linux**；Windows 不支持（`kit.sh` 会直接说明并退出，可以用 WSL 2 里的 Linux）。

## 三种模式

每台机器选一种：

| 模式 | 命令 | 这台机器做什么 |
|:--|:--|:--|
| relay | `./kit.sh relay [--port 7400]` | 只运行独立中继，不装 DSH。适合只做转发的机器或公网服务器 |
| server | `./kit.sh server <名字> <本机局域网IP>` | 装 DSH 和插件，插件在本机运行内置中继 |
| slaver | `./kit.sh slaver <名字> <中继IP>` | 装 DSH 和插件，连接别处运行的中继（server 的内置中继，或 relay 模式的机器） |

中继端口默认 7400，三种模式都可以用 `--port N` 改（slaver 填的是对方中继的端口）。

## 运行环境（自动选择）

`kit.sh` 自己判断 DSH 在这台机器上怎么运行，`./kit.sh doctor` 会打印它选了哪种、为什么。想换就加 `--env desktop|cli|kit`。

| | 桌面版（macOS） | 已有 dsh 命令行 | 全新安装（装在 kit 文件夹里） |
|:--|:--|:--|:--|
| 怎么选中 | 找到 `/Applications/DeepSeek Harness.app`（或 `~/Applications`、`DSH_DESKTOP_APP`） | 设了 `DSH_BIN`，或 PATH 上有 dsh（不是桌面版自带的那个） | 前两种都没有 |
| 需要 | 只要桌面版 | Node 24、pnpm、dsh `>=0.2.1-rc.5 <0.3.0` | Node 24、pnpm、能访问 npm 源 |
| relay | 用桌面版自带的运行时 | 用系统 node（≥20） | 用系统 node（≥20） |
| server / slaver | 装进桌面版的 desktop profile，设置写进它的 `cordis.patch.yml`；之后打开桌面版 | 装进 `DSH_HOME`（默认 `trial-kit/home`）的 web profile；`kit.sh` 在 127.0.0.1:3100 启动 | 把 DSH 0.2.1-rc.5 装到 `trial-kit/runtime/`，其余同左 |

顺序：`--env` > 这个文件夹上次用的（记在 `trial-kit/kit.state`）> `DSH_BIN` > 已装好的 `runtime/` > 桌面版 > PATH 上的 dsh > 全新安装。版本不在 `>=0.2.1-rc.5 <0.3.0` 里的桌面版或 dsh 会被跳过。`kit.state` 记下了环境、名字、IP、端口和 `DSH_BIN`/`DSH_HOME`，所以之后的 `start`、`status`、`config`、`uninstall`、`collect` 不用再设环境变量。

relay 模式只需要一个 Node 运行时：中继和 ws 都是包里的 tarball，解开就能跑，不用 npm、不联网。

## 0. 准备

```sh
# 把 aio-trial-kit-0.1.0.tar.gz 拷到每台机器（scp、U 盘都行），解压
mkdir -p ~/aio-trial && tar xzf aio-trial-kit-0.1.0.tar.gz -C ~/aio-trial && cd ~/aio-trial/trial-kit
(cd packages && shasum -a 256 -c ../SHA256SUMS)    # Linux 上用 sha256sum -c
./kit.sh doctor                                    # 打印环境、模式、缺什么，以及本机的 IP 和每个 IP 的用途（记下来）
```

- `doctor` 列出的每个 IP 都标了网卡和用途：局域网/云上 VPC（`10.*`、`172.16–31.*`、`192.168.*`），**Tailscale**（`100.64.0.0/10`，同一个 tailnet 里的机器能连），Docker/虚拟机网桥（`docker0`、`br-*`、`bridge*`，别的机器连不到），代理软件的 TUN（`198.18.*`，连不到）。中继 IP 选另一台机器能连到的那个。
- **两台机器不在同一个局域网**（比如一台在云上）：两边都装 Tailscale，用 Tailscale IP（`100.x.y.z`）当中继 IP。`tailscale status` 里对方显示 `relay "..."`（走 DERP 转发，不是直连）时带宽可能只有几百 KB/s，“在这里打开”加载对方界面要一两分钟，属正常。云主机的安全组不用开 7400（Tailscale 流量不经过它）。

- 用命令行或全新安装时：**Node 24 LTS**（DSH 要求 `^22.19 || >=24`），**pnpm 11** 在 PATH 上（`corepack enable && corepack prepare pnpm@11.28.5 --activate`，或 `npm i -g pnpm@11`）。全新安装要能访问 npm 源（DSH 0.2.1-rc.5 本身和 ws、zod 等公开依赖从 npm 下载）。DSH 的原生依赖（node-pty、koffi）有 macOS/Linux 的 x64 与 arm64 预编译包，不需要编译器。
- 用桌面版时：先打开一次 DeepSeek Harness（初始化它的 profile），然后 **Cmd+Q** 完全退出（关窗口只是隐藏）。`server`、`slaver`、`config`、`uninstall` 在桌面版运行时会拒绝。
- DeepSeek API key：命令行 `export DEEPSEEK_API_KEY=sk-...`，或者启动后在 DSH 设置里填。
- 会监听中继端口的机器（server、relay）：macOS 首次会弹防火墙对话框，点允许；Linux 开了 ufw 的话 `sudo ufw allow 7400/tcp`。
- 试跑设置里 `allowInsecureTransport: true`：局域网里用明文 `ws://`。通道内容仍是端到端加密的，但中继访问密钥是明文传输的，所以只在可信局域网里用。

## 1. 场景一：A 是 server，B 是 slaver

```sh
# A（换成 A 的局域网 IP）
./kit.sh server A 192.168.1.10
# B（填 A 的 IP）
./kit.sh slaver B 192.168.1.10
```

- 命令行环境：装好后直接在 **127.0.0.1:3100** 启动 DSH（前台运行，Ctrl-C 停止），打开终端里打印的带 `token=` 的地址。只装不启动加 `--no-start`，之后 `./kit.sh start`。
- 桌面版：装好后打开 DeepSeek Harness → 左侧 **多机合一**。桌面版的界面端口由系统分配，不是 3100，不影响使用。

1. A → **多机合一** → “允许其他机器连接”：显示“内置中继：正在监听 ws://192.168.1.10:7400/aio-relay/v1”。点 **显示访问密钥**，复制。
2. B → **多机合一** → “外部中继”：地址填 A 页面上的 `ws://<A的IP>:7400/aio-relay/v1`（`kit.sh slaver` 也打印了这个地址），密钥填上一步复制的 → **使用这个中继**。应显示“中继状态：已连接”（没变就点 **刷新**）。
3. 接着做 **3. 配对** 和 **4. 检查清单**。

## 2. 场景二：独立中继 R，A、B 都是 slaver

```sh
# R（第三台机器，或者就在 B 上；只需要 Node 或桌面版）
./kit.sh relay                         # 监听所有网卡的 7400，打印每个局域网 IP 的中继地址和访问密钥；Ctrl-C 停止
./kit.sh relay --background            # 或者在后台运行（日志在 logs/relay.log），./kit.sh stop 停止
# A、B（填 R 的 IP）
./kit.sh slaver A 192.168.1.30
./kit.sh slaver B 192.168.1.30
```

B → “外部中继”：地址 `ws://<R的IP>:7400/aio-relay/v1`，密钥是 R 打印的 → **使用这个中继** → “已连接”。A 不用填中继：添加 B 时用的是配对码里带的中继地址。中继在 B 上时也要填 B 的**局域网 IP**：配对码里带的就是这个地址，写 127.0.0.1 的话 A 会去连它自己。只想监听一个地址时加 `--host <IP>`。

从场景一换到场景二：两边先停掉 DSH（Ctrl-C；桌面版 Cmd+Q）；A 上 **移除** B，B 上 **吊销** A，B 上 **不再使用外部中继**；A 执行 `./kit.sh slaver A <R的IP>`（关掉内置中继），B 执行 `./kit.sh config --ip <R的IP>`。

## 3. 配对

1. B → “对方机器的名字”填 `A` → **生成配对码**（只显示一次）→ **复制**，用私密的方式传给 A。配对码等于 B 的完整控制权，用完就删掉。
2. A → **添加机器** → 粘贴 → **添加**。

## 4. 检查清单（每个场景走一遍）

| # | 操作 | 预期 |
|:--|:--|:--|
| 1 | B 的多机合一页（还是“正在连接”就点 **刷新**） | “中继状态：已连接”；场景一里 A 页显示“2 台机器在线” |
| 2 | B 生成配对码 | 出现 `aio1.` 开头的码，只显示一次 |
| 3 | A 添加 B | 机器列表里有 B，“在线”，显示 B 的 DSH 版本和工作区（默认工作区） |
| 4 | B 再生成一个码并马上 **吊销**；A 用这个码添加 | 被拒绝（“refused this pairing”）；原来的 B 仍然在线 |
| 5 | A 上 B 的卡片 → **在这里打开**；在 B 的界面里开会话，发一句话 | 显示 B 的完整 DSH；B 的模型回答；B 自己的会话列表里也有这个会话 |
| 6 | A 的会话里：“在机器 B 的工作区 default-workspace 里写 notes/from-a.md，内容是 Hello from A” | 出现审批卡片，写明机器 B 和文件 → 批准 |
| 7 | 在 B 上看这个文件（见下） | `Hello from A` |
| 8 | A：“读一下机器 B 上的 notes/from-a.md” | agent 调用 `aio_read_file` |
| 9 | 同上 | 结果里显示 `Hello from A` |
| 10 | A：“读机器 B 上 default-workspace 的 ../outside.txt” | 被拒绝（leaves the workspace directory） |
| 11 | A：“请机器 B 的 agent 在 default-workspace 里列出文件并报告” | `aio_ask_agent` 返回 B 的 agent 的回答；B 的会话列表里有这个任务 |
| 12 | B → “已配对的机器”里 A 那一行 → **吊销** | 列表变空 |
| 13 | A → **刷新** | B 显示“配对被拒绝”；在 B 上的操作都失败 |
| 14 | 每台都执行 `./kit.sh collect` | 输出 `secret scan: no DSH web token, pairing code, pairing token or relay key in the report`（下面列出替换掉的 token） |

第 7 项文件的位置：kit 自己的 home（默认）是 `~/aio-trial/trial-kit/home/documents/deepseek-harness/default-workspace/notes/from-a.md`；桌面版或自己的 `DSH_HOME` 在原来的工作区目录（桌面版默认 `~/Documents/deepseek-harness/default-workspace/`）。

可选：`aio_upload_file` / `aio_download_file`（“把本地的 x.txt 上传到机器 B 的 up/x.txt”）。

**B 没有桌面时**（命令行环境）：在 A 上执行 `ssh -N -L 3200:127.0.0.1:3100 <用户>@<B的IP>`，在 A 的浏览器里打开 B 打印的地址，把 `127.0.0.1:3100` 换成 `localhost:3200`（换个主机名，避免和 A 的界面共用 cookie）。

## 5. 之后

| 命令 | 做什么 |
|:--|:--|
| `./kit.sh status` | 环境、模式、名字、插件装了没有、DSH 和中继是不是在运行 |
| `./kit.sh start` | 命令行环境：按保存的设置再启动 DSH。桌面版：直接打开 app |
| `./kit.sh config --name <新名字>` | 改名字 |
| `./kit.sh config --ip <IP> [--port N]` | server 改内置中继监听的 IP/端口；slaver 改中继 IP（页面上的“外部中继”也要改成新地址） |
| `./kit.sh uninstall` | 删除插件和试跑设置（桌面版：`cordis.patch.yml` 里的 `- id: aio` 一项），停掉并删除独立中继。配对记录和中继密钥留在 DSH 的 home 里 |
| `./kit.sh stop` | 停掉 `relay --background` 启动的中继 |

改了设置要重启 DSH 才生效（命令行 Ctrl-C 后 `./kit.sh start`；桌面版 Cmd+Q 后重新打开）。桌面版的 `config`、`uninstall` 也要先 Cmd+Q。

- 桌面版：插件详情页对这个插件只有开关，没有设置表单，所以设置写在 profile 的补丁层 `~/.dsh/profiles/desktop/cordis.patch.yml`（第一次改之前的原文件备份在 `trial-kit/desktop-backup/`）。安装后保留 `trial-kit` 文件夹：桌面版按路径引用里面的包。桌面版用的不是 `~/.dsh` 时加 `DSH_DESKTOP_HOME=<路径>`（从 Dock 或启动台打开的桌面版看不到终端里 export 的 `DSH_HOME`）。
- 命令行：想装进自己平时用的 home 就先 `export DSH_HOME=~/.dsh`（不设就用 `trial-kit/home`，隔离，建议先这样试）。profile 用 web（多机合一页和“在这里打开”都需要 web 界面）；自己有别的 web 型 profile 时加 `DSH_PROFILE=<名字>`。UI 端口用 `--ui-port N` 改。
- 命令行和桌面版不共用 profile：同一台机器两边都要用就分别装（`--env desktop` 和 `--env cli`，用两个 kit 文件夹）。
- 旧命令还能用：`install-desktop <名字> [<IP>]`、`desktop-config`、`uninstall-desktop`、`start <名字> [<IP>]`（带 IP 是 server，不带是 slaver）、`relay <IP>`、`install`。

## 6. 出问题时发回什么

- 每台都执行 `./kit.sh collect`，把生成的 `trial-kit/aio-report-<主机>-<时间>.tar.gz` 发回。里面有：DSH/中继的终端日志（`logs/`）、环境和 `kit.state`、试跑设置、插件安装日志、`storages/aio.json`（只有 token 的 SHA-256）、kit 自己 home 里的会话日志（桌面版或自己的 home 不带会话）、secret 扫描结果。不包含 `.credentials.yaml` 和 `relay.key`。DSH 打印的界面地址里的 `?token=…`、配对码、配对 token 和中继密钥在打包的副本里都换成 `<redacted>`（本机的日志原样保留）。
- 中继日志（`logs/relay.log`）里每次断开都写了原因：`no answer to pings for N s`（中继认为对方已经不在了）或 `closed by the client (code …)`（对方自己断的）。
- 另外写明：哪个场景、第几项、各台的模式和 IP、`./kit.sh doctor` 的输出、页面上的报错原文（截图）。
- 对照：
  - “the relay refused its access key” → 密钥不对，重新复制。
  - “ECONNREFUSED” / “ETIMEDOUT” → IP 或防火墙的问题。在 B 上执行 `curl http://<中继IP>:7400/aio-relay/v1/health`，应返回 `ok`；`./kit.sh status` 也会检查中继能不能连上。
  - “another connection already uses this machine's address” → 请发回日志（这个问题已经修过，不该再出现）。
  - 中继日志里同一台机器每隔约 60 秒 `disconnected` 又 `connected`（通常是慢链路上“在这里打开”加载对方界面时）→ 旧版中继的问题，已修复：换用新的试跑包，**中继那台和两边的 DSH 都要重新安装**（见下面“换新版试跑包”）。
  - 安装失败 → 把终端输出和 `home/profiles/web/.plugin-manager/logs/`（桌面版：`~/.dsh/profiles/desktop/.plugin-manager/logs/`）一起发回。

试跑结束：两边吊销/移除配对，停掉 DSH 和中继，`./kit.sh uninstall`，删除 `~/aio-trial`。

## 换新版试跑包

新包的插件版本号没变（0.1.0）。从这一版起，`kit.sh` 按包的 SHA256SUMS 判断装的是不是这个包：新包解压到旧文件夹上，下一次 `server`/`slaver` 会先删掉已装的插件再装新的，`relay` 会重新解出中继。`home/`、`relay.key`、`kit.state`、配对记录都留着，不用重新配对。

1. 停掉 DSH（Ctrl-C；桌面版 Cmd+Q）和中继（前台的 Ctrl-C；`--background` 的 `./kit.sh stop`）。
2. 把新包解压到同一个位置：`tar xzf aio-trial-kit-0.1.0.tar.gz -C ~/aio-trial`（覆盖 `kit.sh`、`packages/`、`TRIAL.md`、`SHA256SUMS`）。
3. 按原来的模式再执行一次：`./kit.sh relay ...`、`./kit.sh server|slaver <名字> <IP>`（输出里有 “replacing the installed plugin with this kit's build”），然后 `./kit.sh start` 或打开桌面版。

想留一份旧的：先 `cp -R ~/aio-trial/trial-kit ~/aio-trial/trial-kit.old`。

## 远端没有桌面（只用 tailscale serve 打开界面）

`./kit.sh server|slaver ... --public-url https://<主机>.<tailnet>.ts.net:3443/`：DSH 仍只监听 127.0.0.1，打印的地址换成这个 URL，并把它的主机名加进 `--trusted-host`（记进 `kit.state`，之后 `./kit.sh start` 自动带上）。对应的 `tailscale serve --https=3443 http://127.0.0.1:3100` 自己配。

`NODE=/path/to/node PNPM=/path/to/pnpm(.mjs)`：不用 PATH 上的 node/pnpm（`.mjs` 用 `NODE` 运行），也记进 `kit.state`。
