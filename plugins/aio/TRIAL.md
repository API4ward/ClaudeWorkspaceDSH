# 多机合一：两台真机试跑

A = mini（本机 Mac），B = 另一台（macOS 或 Linux）。已经装了 DSH 桌面版或 dsh 命令行的机器，看 0 节后面的两小节。两台用同一个试跑包 `aio-trial-kit-0.1.0.tar.gz`（在 A 的 `plugins/aio/dist/`，由 `plugins/aio/scripts/pack-trial-kit.sh` 生成）。什么都没发布；插件的 4 个包和独立中继都从包里装。`kit.sh` 创建的东西（DSH 运行时、`DSH_HOME`、工作区、日志）都在解压出的 `trial-kit/` 里，不动 `~/.dsh`。

## 0. 准备（A、B 都做；场景二的第三台中继机器只需要 Node）

- **Node 24 LTS**（DSH 要求 `^22.19 || >=24`）。
- **pnpm 11** 在 PATH 上（DSH 用 pnpm 装插件）：`corepack enable && corepack prepare pnpm@11.28.5 --activate`，或 `npm i -g pnpm@11`。
- 能访问 npm 源：DSH **0.2.1-rc.5** 本身和公开依赖（ws、zod 等）从 npm 下载；我们的包只从试跑包里装。DSH 的原生依赖（node-pty、koffi）有 macOS/Linux 的 x64 与 arm64 预编译包，不需要编译器。
- DeepSeek API key（A 和 B 的 agent 都要用）。
- A、B 在同一局域网。会监听中继端口 7400 的机器：macOS 首次会弹防火墙对话框，点允许；Linux 开了 ufw 的话执行 `sudo ufw allow 7400/tcp`。

```sh
# 把 aio-trial-kit-0.1.0.tar.gz 拷到 B（scp、U 盘都行）；A 也解压一份
mkdir -p ~/aio-trial && tar xzf aio-trial-kit-0.1.0.tar.gz -C ~/aio-trial && cd ~/aio-trial/trial-kit
(cd packages && shasum -a 256 -c ../SHA256SUMS)    # Linux 上用 sha256sum -c
./kit.sh doctor                                    # 检查 Node/pnpm，并列出本机局域网 IP，记下来
./kit.sh install                                   # 把 DSH 装到 runtime/，把插件装到 home/（web profile）
export DEEPSEEK_API_KEY=sk-...                     # 也可以启动后在 DSH 设置里填
```

`./kit.sh start <名字> [<中继IP>]` 在 **127.0.0.1:3100** 以 web profile 启动 DSH（前台运行，Ctrl-C 停止）。打开终端里打印的带 `token=` 的地址。试跑设置写在 `trial-kit/trial.patch.yml`：`allowInsecureTransport: true`（局域网里用明文 `ws://`；通道内容仍是端到端加密的，但中继访问密钥是明文传输的，所以只在可信局域网里用），工作区目录在 `trial-kit/home/documents/`。

**B 没有桌面时**：在 A 上执行 `ssh -N -L 3200:127.0.0.1:3100 <用户>@<B的IP>`，在 A 的浏览器里打开 B 打印的地址，把 `127.0.0.1:3100` 换成 `localhost:3200`（换个主机名，避免和 A 的界面共用 cookie）。


### 已经装了 DSH 桌面版（macOS）

不需要 Node、npm、pnpm（`kit.sh` 用桌面版自带的运行时），要能访问 npm 源（ws、zod 等公开依赖）。桌面版用自己的 `~/.dsh/profiles/desktop`；用它**代替** `./kit.sh install` 和 `./kit.sh start`。

1. 打开一次 DeepSeek Harness（初始化它的 profile），然后 **Cmd+Q** 完全退出（关窗口只是隐藏，后台还在运行）。
2. 安装，同时写入试跑设置。名字是别的机器看到的名字；这台要运行中继（场景一的 A）就再加本机局域网 IP：

   ```sh
   cd ~/aio-trial/trial-kit
   ./kit.sh install-desktop B                 # 只连接别人的中继
   ./kit.sh install-desktop A 192.168.1.10    # 这台运行中继，换成本机局域网 IP
   ```

   它找到 `/Applications/DeepSeek Harness.app`（在别处时加 `DSH_DESKTOP_APP=<.app 路径>`）；桌面版还在运行、或者从没打开过时会拒绝；用桌面版自带的 `dsh plugin --profile desktop add` 安装插件；把 `machineName`、`allowInsecureTransport: true`（局域网 `ws://`）、`relayServer.enabled/host/port` 写进 `~/.dsh/profiles/desktop/cordis.patch.yml` 的 `- id: aio` 一项（改之前的原文件备份在 `trial-kit/desktop-backup/`）。
3. 重新打开 DeepSeek Harness → 左侧 **多机合一**，之后按 1–4 节做。

- 桌面版 0.2.2-rc.5 的 **插件 → 多机合一** 页面只有开关和说明，没有这个插件的设置表单，所以设置写在 profile 的补丁层里。要改：Cmd+Q 退出，`./kit.sh desktop-config <名字> [<中继IP>]`（中继端口：`RELAY_PORT=7500 ./kit.sh desktop-config ...`），再打开。
- 桌面版的界面监听 127.0.0.1 上系统分配的端口，不是 3100。这不影响使用：A 打开 B 的界面走的是通道，B 上的插件会找到本机界面实际监听的端口。
- 安装后保留 `trial-kit` 文件夹：桌面版的 profile 按路径引用里面的包。
- 卸载：Cmd+Q 退出，`./kit.sh uninstall-desktop`（删除插件和 `- id: aio` 设置项；配对记录和中继密钥留在 `~/.dsh` 里），再打开。
- 桌面版用的不是 `~/.dsh` 时加 `DSH_DESKTOP_HOME=<路径>`。从 Dock 或启动台打开的桌面版看不到终端里 export 的 `DSH_HOME`。
- 检查清单里：第 3 项显示的是桌面版的 DSH 版本；第 7 项的文件在桌面版的工作区目录（默认 `~/Documents/deepseek-harness/default-workspace/`）。`./kit.sh collect` 会带上桌面版的插件安装日志和 `storages/aio.json`（不带会话）。

### 已经装了 dsh 命令行（npm）

仍然需要 Node 和 pnpm（上面的准备），但不用再装一份 DSH：

```sh
cd ~/aio-trial/trial-kit
export DSH_BIN="$(command -v dsh)"    # 用已有的 dsh，不往 runtime/ 装
export DSH_HOME=~/.dsh                # 可选：装进你平时用的 home；不设就用 trial-kit/home（隔离，建议先这样试）
./kit.sh install                      # 装进 web profile
./kit.sh start B                      # 在 127.0.0.1:3100 启动，和平时 dsh web 的 3080 不冲突
```

- profile 用 web：多机合一页和“在这里打开”都需要 web 界面，tui、headless 没有。自己建过别的 web 型 profile 的话加 `DSH_PROFILE=<名字>`。
- `DSH_BIN`、`DSH_HOME`、`DSH_PROFILE` 在之后的 `start`、`collect` 里也要有（在同一个终端里执行）。
- 用自己的 `DSH_HOME` 时，工作区就是原来的工作区；`collect` 只带插件安装日志和 `storages/aio.json`，不带会话。
- 插件接受 DSH `>=0.2.1-rc.5 <0.3.0`；版本不是 0.2.1-rc.5 时 `install` 只打印提示。
- 命令行和桌面版不共用 profile：两边都要用就分别装（`install` 和 `install-desktop`）。

## 1. 场景一：中继由 A 的插件运行，B 经局域网连接

```sh
# A
./kit.sh start A 192.168.1.10          # 换成 A 的局域网 IP
# B
./kit.sh start B
```

1. A → 左侧 **多机合一** → “允许其他机器连接”：显示“内置中继：正在监听 ws://192.168.1.10:7400/aio-relay/v1”。点 **显示访问密钥**，复制。
2. B → **多机合一** → “外部中继”：地址填 A 页面上显示的那个 `ws://<A的IP>:7400/aio-relay/v1`（照抄），密钥填上一步复制的 → **使用这个中继**。应显示“中继状态：已连接”。
3. 继续下面的 **配对** 和 **检查清单**。

## 2. 场景二：独立中继（在第三台机器 R 上，或者就在 B 上）

先停掉两边的 DSH（Ctrl-C）。在场景一里配过的话：A 上 **移除** B，B 上 **吊销** A，B 上 **不再使用外部中继**。A 是桌面版时：Cmd+Q 退出，`./kit.sh desktop-config A`（不带 IP，关掉内置中继），再打开，代替下面的 `./kit.sh start A`。

```sh
# R（或 B）：只需要 Node，不需要装 DSH；会打印中继地址和访问密钥
./kit.sh relay 192.168.1.30            # 换成 R 的局域网 IP；不要用 127.0.0.1
# A、B（不带中继 IP）
./kit.sh start A
./kit.sh start B
```

B → “外部中继”：地址 `ws://<R的IP>:7400/aio-relay/v1`，密钥是 R 打印的 → **使用这个中继** → “已连接”。中继在 B 上时也要填 B 的**局域网 IP**：配对码里带的就是这个地址，写 127.0.0.1 的话 A 会去连它自己。

## 3. 配对

1. B → “对方机器的名字”填 `A` → **生成配对码**（只显示一次）→ **复制**，用私密的方式传给 A。配对码等于 B 的完整控制权，用完就删掉。
2. A → **添加机器** → 粘贴 → **添加**。

## 4. 检查清单（每个场景走一遍，对应单机试跑的 14 项）

| # | 操作 | 预期 |
|:--|:--|:--|
| 1 | B 的多机合一页（还是“正在连接”就点 **刷新**） | “中继状态：已连接”；场景一里 A 页显示“2 台机器在线” |
| 2 | B 生成配对码 | 出现 `aio1.` 开头的码，只显示一次 |
| 3 | A 添加 B | 机器列表里有 B，“在线”，显示 DSH 0.2.1-rc.5 和 B 的工作区（默认工作区） |
| 4 | B 再生成一个码并马上 **吊销**；A 用这个码添加 | 被拒绝（“refused this pairing”）；原来的 B 仍然在线 |
| 5 | A 上 B 的卡片 → **在这里打开**；在 B 的界面里开会话，发一句话 | 显示 B 的完整 DSH；B 的模型回答；B 自己的会话列表里也有这个会话 |
| 6 | A 的会话里：“在机器 B 的工作区 default-workspace 里写 notes/from-a.md，内容是 Hello from A” | 出现审批卡片，写明机器 B 和文件 → 批准 |
| 7 | B 上 `cat ~/aio-trial/trial-kit/home/documents/deepseek-harness/default-workspace/notes/from-a.md` | `Hello from A` |
| 8 | A：“读一下机器 B 上的 notes/from-a.md” | agent 调用 `aio_read_file` |
| 9 | 同上 | 结果里显示 `Hello from A` |
| 10 | A：“读机器 B 上 default-workspace 的 ../outside.txt” | 被拒绝（leaves the workspace directory） |
| 11 | A：“请机器 B 的 agent 在 default-workspace 里列出文件并报告” | `aio_ask_agent` 返回 B 的 agent 的回答；B 的会话列表里有这个任务 |
| 12 | B → “已配对的机器”里 A 那一行 → **吊销** | 列表变空 |
| 13 | A → **刷新** | B 显示“配对被拒绝”；在 B 上的操作都失败 |
| 14 | 两台都执行 `./kit.sh collect` | 输出 `secret scan: no pairing token or relay key ...` |

可选：`aio_upload_file` / `aio_download_file`（“把本地的 x.txt 上传到机器 B 的 up/x.txt”）。

## 5. 出问题时发回什么

- 两台（以及 R）都执行 `./kit.sh collect`，把生成的 `trial-kit/aio-report-<主机>-<时间>.tar.gz` 发回。里面有：DSH/中继的终端日志（`logs/`）、`trial.patch.yml`、环境信息、插件安装日志（`home/profiles/web/.plugin-manager/logs/`）、`home/storages/aio.json`（只有 token 的 SHA-256）、会话日志、secret 扫描结果。不包含 `.credentials.yaml` 和 `relay.key`。
- 另外写明：哪个场景、第几项、两台的 IP、页面上的报错原文（截图）。
- 对照：
  - “the relay refused its access key” → 密钥不对，重新复制。
  - “ECONNREFUSED” / “ETIMEDOUT” → IP 或防火墙的问题。在 B 上执行 `curl http://<中继IP>:7400/aio-relay/v1/health`，应返回 `ok`。
  - “another connection already uses this machine's address” → 请发回日志（这个问题已经修过，不该再出现）。
  - `./kit.sh install` 失败 → 把终端输出和 `home/profiles/web/.plugin-manager/logs/` 一起发回。

试跑结束：两边吊销/移除配对，Ctrl-C 停止，删除 `~/aio-trial`。
