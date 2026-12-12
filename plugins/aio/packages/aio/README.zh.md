---
description: "多机合一 Host 服务：中继连接、端到端加密通道、配对、机器路由，以及为配对机器提供的工作区操作和 agent 任务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-aio

[English](README.md) | 中文

## 概述

[多机合一](../aio-bundle/README.zh.md) 的 Host 侧，服务 `ctx.aio`。它保存本机在中继上的地址、主动连接中继、向已添加的机器打开端到端加密通道，并接受持有本机配对码的机器打开的通道。通过通道，它在已登记的工作区内提供文件操作、把任务交给本机 agent、把对方浏览器的请求转给本机只绑回环的 web 界面；也可以自己运行中继。页面用 `aio` Remote 命名空间；[tool-aio](../tool-aio/README.zh.md) 用 `ctx.aio.call`。

## 目录

- [使用方式](#use-this-package)
- [实现机制](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

打开 bundle 即可；设置见 [bundle README](../aio-bundle/README.zh.md)。服务需要 `storageDomain` 和 `credentials`；组合中有的话，会用 `webServer`、`connection`（web profile）提供浏览器路由并转发到本机界面，用 `workspaceRegistry` 列工作区，用 `sessionController` 与 `agents` 执行 agent 任务。

| Remote（`aio`） | 作用 |
|:--|:--|
| `snapshot()` / `refresh()` | 读状态；`refresh` 先检查每台已添加的机器 |
| `addMachine(code, name)` / `removeMachine(id)` | 用配对码添加（握手成功前什么都不保存）/ 移除并删除其密钥 |
| `issuePairing(name)` / `revokePeer(id)` | 生成只显示一次的配对码 / 吊销并立即断开 |
| `setHomeRelay(url, key)` | 经外部中继可被连接；URL 为空则停止 |
| `relayServerKey()` | 内置中继的访问密钥，填到另一台机器的“外部中继”里用 |

拒绝统一为 `RemoteError('aio/refused', …, { code })`，code 为 `invalid-input`、`not-found`、`unreachable`、`unauthorized`、`incompatible`、`outside-workspace`、`too-large`、`timeout`、`remote-failed`。

<a id="understand-the-implementation"></a>
## 实现机制

<details>
<summary>实现细节——点击展开</summary>

| 文件 | 作用 |
|:--|:--|
| `src/relay-client.ts` | 每个中继地址一条自动重连的 WebSocket，以本机地址注册 |
| `src/channel.ts` | 握手 `HS1/HS2/HS3`（临时 X25519，HKDF-SHA256 以 SHA-256(token) 为盐，HMAC 确认）；AES-256-GCM 帧，计数器严格递增；未知或被吊销的通道回 `RESET` |
| `src/mux.ts` | 通道上的流：RPC、HTTP 请求、WebSocket 升级；正文按 256 KiB 分块并遵从中继背压 |
| `src/serve.ts` | 配对机器能请求的：`hello`、`list`、`read`、`write`、`readBytes`、`writeBytes`、`ask`；HTTP/WebSocket 转发到本机回环 web 界面，带本机自己的 cookie |
| `src/routes.ts` | 本机的 `/aio/m/<id>/…` 和 `/aio/m/<id>/api/remote.mux`，由 `connection.requestRejection` 把关 |
| `src/ops.ts` | 工作区文件操作；所有路径规范化后必须在工作区内 |
| `src/agent-task.ts` | 在工作区新建会话、提交任务、等 `turn/end` |
| `src/index.ts` | `AioService`：状态（存储域 `aio` v1）、凭据（`aio/machine-<id>`、`aio/home-relay`、`aio/relay-server`）、内置中继 |

转发给其他机器的请求在结果不明时从不重放；只有对方回了 `RESET`（表示它没处理）时才重试一次。

</details>

<a id="model-experience"></a>
## 模型体验

本包不直接面向模型；工具在 [tool-aio](../tool-aio/README.zh.md)。不向提示词或上下文注入任何内容。

#### KV Cache 影响

无。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 配对机器以本机 owner 身份行事；受限配对是后续工作。
- 传输整文件经内存，上限 `maxTransferBytes`。
- 每个中继地址只有一条连接，使用打开它时的密钥。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作备注——点击展开</summary>

中继包是 devDependency，构建时内联打进本包，发布的 Host 包不依赖它。

</details>
