---
description: "多机合一 bundle：经中继把多台 DSH 连成一个，在一台机器上浏览和操作另一台的工作区。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-aio-bundle

[English](README.md) | 中文

## 概述

在要连起来的每台机器的 **插件** 页打开本 bundle。之后机器 A 能看到机器 B 的工作区，能在自己的页面里打开 B 的完整 DSH 界面（在那里开的会话运行在 B 上，用 B 的模型、工具和审批），A 的 agent 还能在 B 的工作区里读写、上传、下载文件，或把任务交给 B 的 agent。两台机器从不直连：都主动连到一个中继（可以由其中一台运行，也可以部署在任何地方），彼此交换的一切都是端到端加密的。

**配对码等于签发它的机器的完整控制权。** 持有 B 的配对码的人能看到 B 上所有工作区和文件，并能让 B 的 agent 或终端以 B 的系统用户身份执行任意命令。只发给你自己的机器，不用时吊销。

## 目录

- [使用方式](#use-this-package)
- [安全模型](#security-model)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

1. **安装并打开**：A 和 B 都装上并打开“多机合一”。
2. **选中继**：让其中一台运行（插件设置 `relayServer.enabled`，以及 `host`、`port`、TLS 文件、`publicUrl`），或者运行独立中继（`npx @api4ward/dsh-aio-relay`，见其 README），在 B 的“多机合一”页的“外部中继”里填地址和访问密钥。中继由 A 运行、要连的是 B 时，A 的页面会显示中继地址，点“显示访问密钥”可以拿到给 B 用的密钥。这个地址必须是别的机器够得着的（局域网 IP 或 `publicUrl`，不能是 `127.0.0.1`），因为配对码里带的就是它。页面会显示 B 是否已连接。
3. **配对**：在 B 的“多机合一”页“允许其他机器连接”里填 A 的名字，生成配对码（只显示一次）。
4. **添加**：在 A 的“多机合一”页“添加机器”里粘贴配对码，B 和它的工作区随即出现。
5. **操作**：“在这里打开”在 A 的页面里显示 B 的 DSH；“新标签页打开”打开 A 的 `/aio/m/<机器>/`。在 A 的会话里，agent 可以使用 `aio_*` 工具。

每台机器都可以同时给别人发配对码、也添加别的机器。一个中继可以服务任意多台。

| 设置（`aio`） | 默认值 | 含义 |
|:--|:--|:--|
| `machineName` | 主机名 | 给别的机器看的名字 |
| `relayServer.enabled` | `false` | 本机运行中继 |
| `relayServer.host` / `port` | `127.0.0.1` / `7400` | 监听地址；必须是具体 IP，不能是 `0.0.0.0` |
| `relayServer.tlsCertFile` / `tlsKeyFile` | 空 | PEM 文件；配置后中继用 `wss://` |
| `relayServer.publicUrl` | 空 | 别的机器连中继用的地址，如 `wss://relay.example.com/aio-relay/v1` |
| `allowInsecureTransport` | `false` | 允许回环以外的明文 `ws://` |
| `requestTimeoutMs` | `30000` | 握手与请求时限 |
| `maxTransferBytes` | 20 MiB | 单个上传/下载文件上限 |

工具设置（`tool-aio`）：`maxOutputBytes`（65536）、`askBeforeChanges`（true）、`agentWaitSeconds`（300）。

<a id="security-model"></a>
## 安全模型

- **默认不暴露任何东西**：不开中继、不填外部中继时，插件既不监听也不连外。B 自己的 web 界面始终只在 127.0.0.1；能被够到的只有它的多机合一通道，而且只经中继。
- **中继不受信**：机器之间用配对 token 互相认证——以 token 的 SHA-256 为密钥的临时 X25519 握手；数据帧用 AES-256-GCM 并防重放。中继读不到、改不了、也冒充不了任何一端；它只能看到哪些地址在线、谁和谁通信、流量多少，能做的坏事只有丢包。
- **中继有自己的访问密钥**，陌生客户端不能注册。连中继走 `wss://`；明文 `ws://` 只允许回环地址，除非显式打开 `allowInsecureTransport`。可信局域网以外，推荐 TLS 中继（例如 Caddy/nginx 在前、中继只绑 `127.0.0.1`）或 WireGuard/Tailscale 网络。
- **密钥保管**：B 只存每个 token 的 SHA-256；A 把 token 和中继密钥存在 DSH 凭据库（`$DSH_HOME/.credentials.yaml`，与模型 API key 同处）。配对码只显示一次，之后不出现在页面、日志、Remote 结果、工具输出或会话日志里。
- **每个请求都经过认证**：握手成功才有通道；吊销配对立即关闭它的所有通道。
- A 上的 `/aio/m/` 只接受 A 已登录的浏览器；A 的 cookie 不会离开 A，B 自己的登录 cookie 也不会离开 B。

<a id="model-experience"></a>
## 模型体验

间接地，通过 [tool-aio](../tool-aio/README.zh.md)：七个工具（`aio_machines`、`aio_list_files`、`aio_read_file`、`aio_write_file`、`aio_upload_file`、`aio_download_file`、`aio_ask_agent`）。没有在其他机器上运行命令的工具，这类工作交给那台机器的 agent。除此之外不向模型上下文注入任何内容。

#### KV Cache 影响

bundle 打开期间工具列表固定；开关 bundle 时工具定义变化一次。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 配对授予签发机器上的完整 owner 权限；只读或按工作区限权的配对是后续工作。
- B 的界面运行在 A 的同源子路径下，会与 A 共用浏览器本地存储（只影响界面偏好）。
- 要被“打开界面”的机器必须以 web profile 运行；文件与 agent 任务在任何装了本插件的 profile 下都可用。
- 没有中继冗余、自动发现或点对点直连。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作备注——点击展开</summary>

在 ClaudeWorkspaceDSH 中按 DSH 0.2.1-rc.5 构建与测试。验收（`plugins/aio/scripts/instances.sh` + `trial.mjs`）在一台机器上用不同 home 启动两个 DSH 实例，两种中继模式各跑一遍。

</details>
