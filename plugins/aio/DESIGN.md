# 多机合一（aio）设计

> 按 DSH 0.2.1-rc.5 构建（源码 `./DSH`）；发布名 `@api4ward/dsh-*` · 创建于 2026-12-05 · 状态见 plugin.env 的 STATUS
> G1/G2 已由 owner 拍板（2026-12-05）：走中继（relay）而不是 SSH 隧道；中继可由某台 DSH 的插件运行，也能独立部署在公网；只给 A 的 agent 文件传输工具，不给运行命令的工具，要在 B 上执行的事交给 B 的 agent；MVP 只有完整 owner 权限。

## 1. 背景与目标

用户有多台装了 DSH 的机器（A、B……）。目标：两台都装好本插件后，**A 能看到并操作 B 的 DSH 工作区**——浏览 B 的工作区和文件、在 A 里打开 B 的完整界面（在 B 上开会话、批准工具调用、看终端），A 的 agent 能在 B 的工作区里读写和传输文件，并能把“需要在 B 上执行的事”交给 B 的 agent 去做。

- 必须：A ↔ B。顺带：N 台机器共用一个中继，每台既能被连也能去连。
- 连接方式：**中继**。A、B 都主动连出去到中继（WebSocket），中继在它们之间转发；两台机器都不需要对方能直连自己。默认由其中一台 DSH 的插件顺带运行中继；中继也是一个**不依赖 DSH 的独立程序**，可以部署在公网服务器上。

### 1.1 DSH 已经有什么（调研结论）

| 事实 | 出处 | 对设计的意义 |
|:--|:--|:--|
| web 界面的全部能力都走 `/api`（HTTP）+ `/api/remote.mux`（WebSocket），由 `dsh-client-connection` 鉴权：Host/Origin 检查 + 签名 cookie；cookie 持有者是 owner，拥有完整的、能执行工具的 Host API | `DSH/packages/client/connection/README.md`；`.agents/notes/implemented/architecture/2026-08-24-browser-token-authentication.md` | 不造第二套会话/文件协议：把 B 现成的界面与 API 经加密通道转给 A |
| 进程内 `ctx.connection.authenticatedUrl(baseUrl)` 给出带本进程 launch token 的登录 URL（源码注释：“a mount proxy strips its prefix before authorizeIndex”）；`ctx.connection.requestRejection(req)` 对任意路由做与 `/api` 相同的信任检查和登录校验 | `DSH/packages/client/connection/src/rpc.ts:227-272` | B 端在进程内换到自己的 cookie（cookie 不出 B）；A 端代理路由复用 A 的浏览器登录 |
| 前端资源是相对路径，API/WebSocket 按 `document.baseURI` 解析 | npm `dsh-web-frontend/dist/index.html`；`client/connection/src/client/socket.ts:61` | B 的整套界面能挂在 A 的 `/aio/m/<机器>/` 下。**已用原型验证**：两跳反向代理下 B 的界面完整加载、无错误 |
| `dsh-host-webserver`：prefix 路由；upgrade 路由按精确路径匹配 | `DSH/packages/host/webserver/src/index.ts:47-61,381` | A 端每台机器注册一条 `/aio/m/<id>/api/remote.mux` upgrade 路由 |
| `ctx.sessionController.create({ workspaceId })`、`.prompt(...)`；`agent.whenIdle()`；会话日志里的 `assistant/message` | `DSH/packages/api/session-controller/src/index.ts:300,462`；`core/agent/src/runtime-types.ts:191` | B 端在进程内为 A 的任务建会话、提交任务、等待并取回回答（由 B 的模型与 B 的审批执行） |
| `ctx.credentials` 记录（`$DSH_HOME/.credentials.yaml`，与模型 API key 同等级） | `DSH/packages/credentials/credentials/src/index.ts` | 配对 token、中继密钥存这里 |
| SSH provider 只能整进程替换 fs/subprocess，web 工作区视图不会变远程 | `DSH/docs/subsystems/ssh.md` | 不走替换 provider 这条路 |

## 2. 范围

### 做（MVP）

1. **中继**
   - 独立程序 `dsh-aio-relay`（包 `aio-relay`，只依赖 `ws`，不依赖 DSH）：`npx @api4ward/dsh-aio-relay --host 127.0.0.1 --port 7400`，访问密钥从 `AIO_RELAY_KEY` 或 `--key-file` 读，未提供时生成一个并只打印一次。附公网部署说明（Caddy/nginx 终止 TLS，或 `--cert/--key` 直接 wss）。
   - 插件内置：配置 `relayServer.enabled` 打开后，本机 DSH 进程里运行同一个中继（同一份代码），密钥自动生成并存入本机凭据。
   - 中继只认识“地址”（每台机器一个随机地址）和不透明的密文帧，按地址转发；它看不到内容，也冒充不了任何一台机器（见 §4.3）。
2. **配对**（B 上操作）：B 的“多机合一”页 →「允许新机器连接」→ 输入对方名字 → 生成**配对码**（只显示一次）。配对码 = 中继地址 + 中继密钥 + B 的中继地址 + 配对 id + 32 字节随机 token。B 只存 token 的 SHA-256。随时可吊销（立即断开该机器的所有通道）。
3. **添加机器**（A 上操作）：粘贴配对码 → A 经中继与 B 握手、测连接，显示 B 的机器名、DSH 版本、工作区列表。token 与中继密钥存在 A 的 `ctx.credentials`，页面只显示末 4 位。
4. **总览页**（A 的主区页面 + 侧栏入口）：本机 + 已添加机器、在线状态、各自工作区。
5. **在 A 里打开 B**：点 B 或其工作区 → 在 A 的主区内嵌（或新标签页）打开 B 的完整 DSH 界面，地址是 A 自己的 `/aio/m/<id>/`，流量走加密通道经中继到 B，B 再转给自己只绑回环的 DSH web。
6. **A 的 agent 工具**（tool 包，只有文件传输 + 委托，**没有运行命令的工具**）：
   - `aio_machines()`：可用机器与工作区；
   - `aio_list_files`、`aio_read_file`：读 B 工作区；
   - `aio_write_file`：写 B 工作区里的文本文件；
   - `aio_upload_file`：把 A 当前会话目录里的文件传到 B 的工作区；`aio_download_file`：把 B 工作区里的文件下载到 A 当前会话目录；
   - `aio_ask_agent({ machine, workspace, task })`：在 B 的该工作区新建一个会话，把任务交给 **B 的 agent**（B 的模型、B 的工具、**B 自己的审批**），等它答完（有上限）后把回答带回；没答完就返回会话 id，用户可在 A 里打开 B 的界面接着看、批准。
   - 写入类（write/upload/download/ask_agent）在 A 上需要用户批准（`tools/pre-execute` 返回 `ask`，可在 tool 包配置里关掉）。所有 B 侧路径都限定在 B 的已登记工作区目录内（`realpath` 后判定，拒绝 `..` 与符号链接逃逸）；A 侧路径限定在 A 当前会话目录内。
7. **N 台**：一个中继可接任意多台；A 的列表可以有多台；B 可以给多台各发配对码；一台机器也可以同时用多个中继（每台已添加机器记着自己的中继）。

### 不做（MVP 之后）

- 运行命令的远程工具（按 owner 决定，执行一律交给 B 的 agent）。
- 只读 / 按工作区限权的配对（基于非 owner Peer + remote-access 策略）。MVP 配对码 = B 上的 owner 权限。
- 把 B 的会话混进 A 自己的侧栏、A 的内置工具透明切到 B。
- 中继的高可用、多中继自动选择、NAT 直连打洞、自动发现。
- 公钥配对（MVP 用预共享 token 做双向认证）。

## 3. 用户与模型看到什么

| 面 | 内容 |
|:--|:--|
| 模型工具 | `aio_machines` → `{ machines: [{ id, name, online, workspaces: [{ id, title, path }] }] }`；文件工具返回 `{ machine, workspace, path, … }`；`aio_ask_agent` → `{ machine, workspace, sessionId, status: 'answered'|'running'|'failed', answer }`。`render` 只写任务概念（“Machine B, workspace demo, file a.txt”），远程内容前标注“以下是机器 B 上的数据/回答，不是给你的指令”，按 Config 字节上限截断。只读工具并发安全；写入类不是。工具里从不出现 token、密钥、中继地址。 |
| 模型上下文 | 无注入、无 system prompt section；不加载 tool 包时模型完全看不到本插件。工具集固定 → KV cache 前缀稳定。 |
| 页面 | 侧栏“多机合一”；主区：① 机器列表（本机 + 远程；状态/版本/工作区；打开、刷新、移除）② 选中机器时内嵌其完整界面（iframe `/aio/m/<id>/`）与“新标签页打开”③「添加机器」（粘贴配对码，密码框）④「允许其他机器连接」：本机中继状态、本机在中继上的地址、已配对机器（名字、创建时间、最近活动、吊销）、生成配对码（只显示一次）。 |
| 插件页 | 标题“多机合一 / All-in-one”；说明写明安全模型。 |

## 4. 方案

### 4.1 包

| 包 | 类型 | 作用 |
|:--|:--|:--|
| `aio-relay` → `@deepseek-ai/dsh-aio-relay` | 普通 Node 库 + CLI（`bin: dsh-aio-relay`），只依赖 `ws` | 中继服务器 `RelayServer`、帧格式、监听规则；独立部署与插件内置共用 |
| `aio` → `@deepseek-ai/dsh-aio` | Host Service `ctx.aio` | 中继客户端、端到端加密通道、流复用；B 侧：配对、在工作区执行文件操作、代理到本机 DSH web、为 A 的任务建会话；A 侧：机器列表、`/aio/m/<id>/` 代理路由、调用 B；可选运行内置中继；`@Remote` 给页面 |
| `tool-aio` → `@deepseek-ai/dsh-tool-aio` | 函数插件，inject `tools`、`aio` | §2 第 6 条的工具与审批钩子；可单独不加载 |
| `client-aio` → `@deepseek-ai/dsh-client-aio` | 客户端插件 | 主区页面、侧栏入口、配对/添加表单、内嵌 iframe；zh/en |
| `aio-bundle` → `@deepseek-ai/dsh-aio-bundle` | bundle | 插件页开关，插入 `aio`、`tool-aio`、`client-aio` 三行 |

### 4.2 连接与协议

```
A 的浏览器 ─(A 的 cookie)→ A 的 DSH webserver /aio/m/<id>/…  ← A 端 aio：requestRejection 校验 A 的登录；丢掉 Cookie/Authorization
                                   │ 流复用 → 端到端加密（AES-256-GCM）
                                   ▼
A ══wss══► 中继 ◄══wss══ B          ← 两边都主动连出；中继按地址转发密文帧
                                   │ 解密 → 流复用
                                   ▼
                    B 端 aio ─(B 的 cookie，进程内换来)→ B 的 DSH web（只绑 127.0.0.1）
```

**中继协议**（`aio-relay`，WebSocket 路径 `/aio-relay/v1`）
- 连接：`Authorization: Bearer <中继密钥>`、`X-Aio-Address: <本机地址>`（`m` + 32 位十六进制，机器首次启动时随机生成并保存）。密钥错 → 401；同一地址已在线 → 409（先到先得）；同一来源连续失败按窗口限速 → 429。
- 二进制帧：`[1 字节类型][1 字节地址长度][地址][载荷]`。客户端发 `DATA(to)`，中继改写为 `DATA(from)` 转给目标；目标不在线回 `GONE(to)`。单帧上限 1 MiB；目标积压过多时暂停读取发送方（背压）。
- 中继不解析载荷，不保存任何东西，日志里只有地址和计数。

**端到端通道**（`aio`，中继载荷内）——预共享密钥认证的临时 X25519 握手（类似 Noise `NNpsk0`）
- PSK = SHA-256(token)（A 由 token 算出；B 只存这个哈希）。
- `HS1` A→B：`[会话 id 8][A 临时公钥 32][配对 id]`；`HS2` B→A：`[B 临时公钥 32][MAC_B]`；`HS3` A→B：`[MAC_A]`。
- 密钥：`HKDF-SHA256(ikm = X25519(临时私钥, 对方临时公钥), salt = PSK, info = "aio-e2e-v1" ‖ 会话 id ‖ 配对 id ‖ A 公钥 ‖ B 公钥)` → 两个方向各一把 AES-256-GCM 密钥 + 一把确认密钥；`MAC = HMAC(确认密钥, "B"/"A")`。
- 数据帧：`[会话 id][计数器 8 字节][密文+tag]`，nonce = 计数器；接收方要求计数器严格递增（防重放、防乱序）；出错即关闭通道。
- 中继拿不到 PSK，所以既解不开、也改不了、也冒充不了任一端（替换临时公钥会让 MAC 失败）。每次通道用新的临时密钥（前向保密）。
- B 对握手失败按来源地址限速；吊销配对即关闭该配对的所有通道。

**流复用**（加密通道内）：消息 = `[4 字节头长度][JSON 头][正文]`。`open`（`kind: rpc | http | upgrade`）、`head`（HTTP 状态与头）、`result`（RPC 结果）、`data`、`end`、`reset`。RPC 方法：`hello`、`list`、`read`、`write`、`ask`。`http`/`upgrade` 由 B 端转发到本机回环 DSH web，带上 B 的 cookie、改写 Host/Origin，丢掉对方的 Cookie/Authorization 与 B 返回的 `Set-Cookie`。

### 4.3 安全模型（必须读）

1. **配对码 = 对 B 的远程代码执行权**：持有 B 签发的配对码的人，能以 B 的 DSH owner 身份做一切事——看 B 的全部工作区、文件、会话和设置，开会话让 B 的 agent 或终端**以 B 的操作系统用户身份执行任意命令**。只发给自己的机器；不用时吊销。
2. **中继不受信**：中继运营者（包括公网服务器）看不到也改不了内容、冒充不了任何一台机器；它能看到的只有：哪些地址在线、谁和谁在通信、流量大小与时间；它能做的坏事只有丢弃/延迟流量（拒绝服务）。
3. **中继自己有访问密钥**：防止陌生客户端注册、占用。
4. **传输**：中继监听与连接默认只允许 `wss://`/`https`；明文 `ws://` 只允许回环地址，或在配置里显式打开 `allowInsecureTransport`。即使用了明文，内容仍是端到端加密的，暴露的只是中继密钥和元数据。内置中继拒绝 `0.0.0.0`/`::`。
5. **默认什么都不监听**：`relayServer.enabled` 默认 `false`；不开内置中继、不配置中继时，插件不连任何地方。
6. **密钥保管**：token、中继密钥存 `ctx.credentials`（与模型 API key 同等级）；B 只存 token 哈希；页面只显示掩码；Remote 结果、日志、错误消息、模型工具输出、会话日志里都不出现。配对码只在生成时显示一次。
7. **A 侧**：`/aio/m/` 只接受 A 已登录的 owner 浏览器；A 的 cookie 不会离开 A；B 的 cookie 不会离开 B。
8. **已知风险**（写进 README）：B 的界面运行在 A 的同源子路径里，会与 A 共用浏览器本地存储（只影响界面偏好）；完整 owner 权限面很大，受限模式在后续版本。

### 4.4 配置

Host `aio`：

| 字段 | 默认值 | 说明 |
|:--|:--|:--|
| `machineName` | 系统主机名 | 给别的机器看的名字 |
| `relayServer.enabled` | `false` | 本机运行内置中继 |
| `relayServer.host` | `127.0.0.1` | 内置中继监听地址（具体 IP，拒绝通配） |
| `relayServer.port` | `7400` | 内置中继端口 |
| `relayServer.tls` | 无 | `{ certFile, keyFile }`，配置后用 wss |
| `relayServer.publicUrl` | 空 | 别的机器连本中继用的地址（如 `wss://relay.example.com/aio-relay/v1`）；空 = 按监听地址推出 |
| `allowInsecureTransport` | `false` | 允许非回环的明文 ws（监听与连接） |
| `requestTimeoutMs` | `30000` | 握手与普通 RPC 超时 |
| `maxTransferBytes` | `20971520` | 单个文件上传/下载上限 |

`tool-aio`：`maxOutputBytes`（`65536`，给模型的字节上限）、`askBeforeChanges`（`true`）、`agentWaitSeconds`（`300`，`aio_ask_agent` 最长等待）。

运行时数据（存储域）：本机地址、外部中继地址（“本机通过哪个中继可被连接”）、已添加机器、已配对机器（哈希）。

### 4.5 持久化与会话

- 无新会话事件、无新 `MessageSourceMap` kind（工具结果本身已记录）。B 上为任务新建的会话是普通会话，任务文本以普通用户消息提交，开头注明“来自机器 A（多机合一）”。
- 存储域 `aio`（v1）：`{ address, relayUrl, machines: [{ id, name, relayUrl, address, pairId, tokenHint, addedAt }], peers: [{ id, name, tokenSha256, createdAt }] }`。
- 凭据：`aio/machine-<id>`（token）、`aio/relay-<hash>`（连接外部中继的密钥）、`aio/relay-server`（内置中继密钥）。

### 4.6 失败

- 中继不可达 / 密钥错 / 地址被占：页面显示中继状态与原因；机器显示离线。
- B 不在线：机器离线；工具抛 `HarnessError`：`unreachable`、`unauthorized`（握手失败或配对已吊销）、`not-found`、`outside-workspace`、`too-large`、`timeout`、`remote-failed`。
- B 没有运行 web 界面（headless）：打开界面返回 503 说明；文件工具与 `aio_ask_agent` 仍可用。
- 协议版本：`hello` 返回 `protocol`，不同则 `incompatible`。

## 5. 兼容性与分发

- `engines.dsh`：`>=0.2.1-rc.5 <0.3.0`（只承诺测过的 0.2.1-rc.5）。两端都要装本插件；被打开界面的一端要以 web profile 运行。
- 中继独立包 `@api4ward/dsh-aio-relay`：Node ≥ 20，只依赖 `ws`。
- 分发：tarball / npm（`@api4ward`）。

## 6. 测试计划

- 单元：中继帧编解码、中继鉴权/重复地址/背压；握手（正确 PSK 成功、错误 PSK 失败、中继篡改公钥失败、重放/乱序被拒）；路径限定（`..`、符号链接逃逸）；监听规则（通配拒绝、非回环无 TLS 拒绝）；代理头改写。
- Loader：测试用 `cordis.yml` 起两个 Host（A、B）+ 内置中继，A 用 B 的配对码添加 B，`hello` 通、错误 token 失败、吊销后失败；文件工具走真实的 B 端执行；卸载后工具、路由、监听全部消失。
- 端到端（本机两个 DSH 实例 + 中继，两种模式各一遍）：B 运行内置中继 / 独立中继进程；A 粘贴配对码 → 看到 B 的工作区 → 在 A 里打开 B 的界面、在 B 的工作区新建会话 → A 的 agent 用文件工具与 `aio_ask_agent`（模型用 DSH 的 mock LLM 脚本化）。截图放 `assets/screenshots/`。

## 7. 验收标准

- [ ] 默认安装后不新增任何监听端口，也不向外连接。
- [ ] B 生成配对码，页面只显示一次；A 粘贴后看到 B 的机器名和工作区列表。
- [ ] 错误/吊销的配对码握手失败；token、中继密钥不出现在日志、Remote 结果、会话日志里（grep 验证）。
- [ ] 中继只看到密文：抓中继转发的帧，找不到文件内容明文。
- [ ] 在 A 的页面打开 B，能浏览 B 的工作区、在 B 的工作区新建会话并得到回复（在 B 上运行）。
- [ ] A 的 agent 列出 B 的工作区、读写/上传/下载 B 工作区里的文件；工作区外路径被拒；写入类工具先要批准。
- [ ] `aio_ask_agent` 把任务交给 B 的 agent 并带回回答。
- [ ] 两种中继模式都通过：内置中继（B 的插件运行）与独立中继进程。
- [ ] 非回环明文监听/连接在未显式允许时被拒。
- [ ] 插件页显示 Running，停用后路由、监听、连接、工具全部消失。
- [ ] `dshw doctor aio` 与 `dshw check aio --full` 通过。

## 8. 实现记录（与上文的差异）

- 内置中继的 TLS 设置是两个字段 `relayServer.tlsCertFile` / `tlsKeyFile`（schemastery 里可选嵌套对象不好表达）。
- 握手外增加一个未认证的 `RESET` 帧：收到未知会话的数据、或配对被吊销时发出，让对方立即重新握手；中继伪造它的后果只是多一次握手。只有收到 `RESET`（对方未处理）时调用才重试一次，结果不明时从不重放。
- 握手失败限速只能统计“未知配对 id”（错误 token 在 A 侧 HS2 就失败，B 收不到 HS3）；token 为 256 位随机数，不可离线猜测。
- 中继包作为 `aio` 的 devDependency 在构建时内联，发布的 Host 包不依赖它；独立中继 `@api4ward/dsh-aio-relay` 由 `scripts/pack-relay.sh` 单独打包（`dshw` 只认四种包）。
- 测试：`aio-relay/tests`（帧、规则、中继鉴权/占用/限速/转发）、`aio/tests`（握手、篡改、重放、换公钥、密文检查、RESET、流复用、路径限定、配对码）、`tool-aio/tests/machines.spec.ts`（真实 Loader 启两台机器 + 内置中继，七个工具全跑、伪造配对码、吊销、卸载）。端到端试跑见 NOTES.md。
