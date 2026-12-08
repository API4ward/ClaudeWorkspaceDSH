# 多机合一：两台真机调试

开发用，不随插件发布。脚本 `scripts/remote.sh`（部署、启停、日志、收集）和 `scripts/remote-trial.mjs`（用 Playwright 同时操作两边的界面，跑配对、打开对方界面、文件工具、长时间浸泡）。

## 拓扑

| | 远端（默认 ssh 主机 `aws-london`） | 本机（Mac） |
|:--|:--|:--|
| 模式 | 独立中继 + server（DSH + 插件 + 内置中继） | slaver，装在 **DSH 桌面版**的 desktop profile 里 |
| 位置 | `~/aio-trial/trial-kit`（kit 自己的 home：`home/`；旧 kit 备份在 `~/aio-trial/trial-kit.old-*`） | `.dshw/run/remote/trial-kit`（桌面版从这里的 tarball 装插件，别删） |
| 进程 | tmux 会话 `dsh`：窗口 `relay` = `./kit.sh relay <IP> --port 7400`，窗口 `web` = `./kit.sh start`（127.0.0.1:3100） | 桌面版（`open -a`） |
| 中继 | 独立中继 `ws://<IP>:7400/aio-relay/v1`；server 的内置中继 `:7401` | “外部中继”填独立中继 `:7400` |

- 远端的 DSH 用 `~/.local/bin/dsh`（kit 自动选 cli 环境），home 在 kit 文件夹里，不碰 `~/.dsh`。界面经 `tailscale serve`（`https://<主机>.ts.net:3443/` → 127.0.0.1:3100）打开：`remote.sh server` 从 `tailscale serve status` 读出这个地址，作为 `--public-url`/`--trusted-host` 记进 `kit.state`。
- Mac → 远端走 Tailscale（这台 Mac 和 aws-london 之间是 DERP 转发 “qnap”，几百 KB/s）。`remote.sh` 自己的 ssh（部署、日志、界面隧道）走 ssh 主机配置，和被测链路无关。

## 设置

都有默认值，要改就设环境变量，或写进 `.dshw/remote.env`（不进 git）：

```sh
AIO_REMOTE=aws-london            # ssh 主机
AIO_REMOTE_DIR=aio-trial         # 远端文件夹（相对远端 home），kit 在 <dir>/trial-kit
AIO_REMOTE_IP=                   # 留空：远端 `tailscale ip -4`
AIO_RELAY_PORT=7400 AIO_SERVER_RELAY_PORT=7401
AIO_REMOTE_PUBLIC_URL=           # 留空：从 tailscale serve status 读；none：不用
AIO_LOCAL_NAME=Mac AIO_LOCAL_ENV=desktop
NODE=~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node        # 默认值；kit 需要 node/pnpm 时用
PNPM=~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.mjs    # .mjs 用 NODE 运行
```

`kit.sh` 本身也认 `NODE`/`PNPM`（放到 PATH 最前面，记进 `kit.state`）。

## 常用命令

```sh
S=plugins/aio/scripts/remote.sh
bin/dshw build && plugins/aio/scripts/pack-trial-kit.sh   # 改了代码：重新打包 kit

# 远端
$S push                 # 拷 kit 过去（保留 home/、relay.key、kit.state、logs/），写 BUILD（提交号、时间）
$S server               # ./kit.sh server <名字> <IP> --port 7401：装插件；包换过就先删再装
$S start [relay|dsh]    # 在 tmux 窗口里（重新）启动；先 Ctrl-C 窗口里原来的进程
$S stop  [relay|dsh]    # Ctrl-C，窗口留一个 shell
$S status               # BUILD、kit status、tmux 窗口、kit 的进程
$S logs relay 100       # 最后 100 行（token、配对码、密钥都替换掉）；$S follow relay 持续看
$S drops                # 中继日志里每台机器的连接/断开次数和最后几次断开
$S collect              # 两边 ./kit.sh collect，远端报告拷到 .dshw/run/remote/reports/

# 本机（桌面版）
$S local quit           # 退出桌面版（相当于 Cmd+Q）——它可能有 owner 没保存的工作，先问
$S local setup          # 解 kit 到 .dshw/run/remote/trial-kit，./kit.sh slaver Mac <远端IP> --port 7400
$S local launch         # open -a 打开桌面版，输出进 .dshw/run/remote/desktop.out（0600）
$S local url            # 带 token 的界面地址存进 .dshw/run/remote/local.url（0600），不打印
$S local status         # 其余参数原样交给本机的 kit.sh

# 驱动界面
AIO_MOCK=1 $S start dsh # 远端 DSH 用 Mac 上的 mock 模型（下面的隧道把远端 :18142 转到 Mac 的 :8142）
AIO_MOCK=1 $S tunnel up # ssh -L 3100 → 远端界面；-R 18142 → mock；$S tunnel down 关掉
$S url                  # 远端界面地址（经隧道）存进 .dshw/run/remote/remote.url（0600）
node plugins/aio/scripts/remote-trial.mjs pair open tools ask-real soak=16 cleanup
```

`remote-trial.mjs` 的阶段：

| 阶段 | 做什么 |
|:--|:--|
| `pair` | 本机填外部中继（地址按远端 IP，密钥经 ssh 读进内存），两边互相生成配对码、添加对方；已经在线就跳过，旧的（离线、被拒绝）先移除 |
| `open` | 两边各“在这里打开”对方一次，记加载时间 |
| `tools` | 远端的 agent（mock 模型，每步换脚本）对本机：`aio_list_files`、`aio_read_file`、`aio_write_file`、`aio_upload_file`、`aio_download_file`、工作区外的路径被拒绝、`aio_ask_agent`（本机的模型回答）。`AIO_LOCAL_MOCK=1`（本机是命令行 + mock）时反过来再做一遍 |
| `ask-real` | 本机（桌面版，owner 配置的真模型）用中文让远端的 agent 回一句话、在远端写一个文件 |
| `soak=N` | N 分钟：两边轮流“在这里打开”对方（每次先清浏览器缓存，界面经链路完整重新加载；只关缓存不够，后面几次几乎全从缓存来），每轮之间检查两边的中继状态和对方是否在线；每次加载记 Tailscale 上和远端之间收发的字节数，最后统计加载时间，并查中继日志里这段时间有没有断开 |
| `cleanup` | 删掉两边工作区里的 `aio-check/` |

两边的 mock 模型由脚本自己在进程里起（Messages API）：没有 tools 的请求（DSH 生成会话标题）回固定标题，最后一条消息带工具结果的回这一步的结束语，其余回这一步的工具调用。DSH 自带的 `llm-mock-server` 按请求顺序出脚本，标题请求会先吃掉工具调用。

检查结果读两边的文件和会话日志（远端经 ssh），不打印 token、配对码、密钥。失败时两边截图存 `.dshw/run/remote/fail-*.png`（可能有配对码，别外传）。

## 命令行彩排（不碰桌面版）

```sh
export AIO_LOCAL_KIT=$PWD/.dshw/run/remote/cli-kit AIO_LOCAL_ENV=cli DSH_BIN=$PWD/node_modules/.bin/dsh \
  NODE=$(command -v node) PNPM=$(command -v pnpm)
$S local slaver Mac <远端IP> --port 7400 --ui-port 3131 --no-start
AIO_MOCK=1 $S local run && sleep 20 && $S local url   # 后台 ./kit.sh start，本机模型是 :8141 的 mock
AIO_LOCAL_MOCK=1 node plugins/aio/scripts/remote-trial.mjs pair open tools
$S local halt
```

工作间根的 npm dsh 要用系统 node：桌面版运行时的 node 24.21 找不到 `node-addon-require-builtin` 的预编译包，启动失败。

## 注意

- 桌面版运行时 `kit.sh` 拒绝 slaver/config/uninstall；`local quit` 会关掉 owner 的窗口，先确认。
- `remote.sh tunnel` 是一个会自动重连的循环（日志 `.dshw/run/remote/tunnel.log`）：链路忙的时候 ssh 到远端可能一分多钟没响应、被 ServerAlive 断掉，远端界面就显示“重新连接中”，看起来像 DSH 出错。它用自己的 ssh 连接（`ControlMaster=no`）。如果 ssh 配置里有 `ControlMaster auto`，不加这个的话 `-L` 会挂到已有的主连接上，ssh 立刻返回、转发却一直留着；清掉：`ssh -O cancel -L 127.0.0.1:3100:127.0.0.1:3100 <主机>`。
- 远端试跑完要恢复成不接 mock：`$S start dsh`（不带 `AIO_MOCK`），`$S tunnel down`。远端的模型 key 在它的 DSH 设置里填。
