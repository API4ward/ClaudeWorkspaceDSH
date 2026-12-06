---
description: "All-in-one Host service: relay connections, end-to-end encrypted channels, pairing, machine routes, and the workspace operations and agent tasks served to paired machines."
kind: "package-reference"
---

# @deepseek-ai/dsh-aio

English | [中文](README.zh.md)

## Summary

The Host side of [All-in-one](../aio-bundle/README.md), as the service `ctx.aio`. It keeps this machine's relay address, connects out to relays, opens end-to-end encrypted channels to added machines, and accepts channels from machines holding one of its pairing codes. Over a channel it serves file operations inside its registered workspaces, hands tasks to its own agent, and forwards the other machine's browser to its own loopback web interface. It can also run the relay itself. The page uses the `aio` Remote namespace; [tool-aio](../tool-aio/README.md) uses `ctx.aio.call`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Switch on the bundle; settings are listed in the [bundle README](../aio-bundle/README.md). The service needs `storageDomain` and `credentials`; it uses `webServer` and `connection` (web profile) for the browser routes and for forwarding to this machine's interface, `workspaceRegistry` for the workspace list, and `sessionController` with `agents` for agent tasks, when they are composed.

| Remote (`aio`) | Effect |
|:--|:--|
| `snapshot()` / `refresh()` | State; `refresh` checks every added machine first |
| `addMachine(code, name)` / `removeMachine(id)` | Add a machine from its pairing code (nothing is stored unless the handshake succeeds) / forget it and its secrets |
| `issuePairing(name)` / `revokePeer(id)` | Issue a code shown once / revoke and disconnect at once |
| `setHomeRelay(url, key)` | Be reachable through an external relay; empty URL stops |
| `relayServerKey()` | Access key of the built-in relay, for another machine's external-relay setting |

Refusals are `RemoteError('aio/refused', …, { code })` with `invalid-input`, `not-found`, `unreachable`, `unauthorized`, `incompatible`, `outside-workspace`, `too-large`, `timeout`, or `remote-failed`.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|:--|:--|
| `src/relay-client.ts` | One reconnecting WebSocket per relay URL, registered under this machine's address |
| `src/channel.ts` | Handshake `HS1/HS2/HS3` (ephemeral X25519, HKDF-SHA256 salted with SHA-256(token), HMAC confirmation), AES-256-GCM frames with strictly increasing counters, `RESET` for unknown or revoked channels |
| `src/mux.ts` | Streams over a channel: RPC calls, HTTP requests, WebSocket upgrades; body chunks of 256 KiB with relay backpressure |
| `src/serve.ts` | What a paired machine may ask: `hello`, `list`, `read`, `write`, `readBytes`, `writeBytes`, `ask`; HTTP/WebSocket forwarding to the loopback web interface with this machine's own cookie |
| `src/routes.ts` | `/aio/m/<id>/…` and `/aio/m/<id>/api/remote.mux` on this machine, behind `connection.requestRejection` |
| `src/ops.ts` | Workspace file operations; every path is canonicalised and must stay inside the workspace |
| `src/agent-task.ts` | Creates a session in the workspace, submits the task, waits for `turn/end` |
| `src/index.ts` | `AioService`: state (`aio` storage domain v1), credentials (`aio/machine-<id>`, `aio/home-relay`, `aio/relay-server`), the built-in relay |

Code relayed to another machine is never replayed after an ambiguous failure; a call is retried once only when the other side answered `RESET`, which means it did not process it.

</details>

<a id="model-experience"></a>
## Model Experience

None directly; the tools live in [tool-aio](../tool-aio/README.md). This package injects nothing into prompts or context.

#### KV Cache effect

None.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- A paired machine acts as this machine's owner; restricted pairings are future work.
- Transfers move whole files up to `maxTransferBytes` through memory.
- One connection per relay URL uses the key it was opened with.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The relay package is a devDependency bundled inline at build time, so the published Host package has no dependency on it.

</details>
