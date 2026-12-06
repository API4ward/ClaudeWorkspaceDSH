---
description: "All-in-one bundle: connect DSH machines through a relay so one can browse and operate another's workspaces."
kind: "package-bundle"
---

# @deepseek-ai/dsh-aio-bundle

English | [中文](README.zh.md)

## Summary

Switch this bundle on in **Plugins** on every machine you want to join. Machine A can then see machine B's workspaces, open B's whole DSH interface inside its own page (sessions there run on B, with B's model, tools, and approvals), and A's agent can read, write, upload, and download files in B's workspaces or hand B's agent a task. The machines never connect to each other directly: both connect out to a relay, which one of the machines can run or which you deploy anywhere, and everything they exchange is end-to-end encrypted.

**A pairing code is full control of the machine that issued it.** Whoever holds B's code can see every workspace and file on B and have B's agent or terminal run any command as B's operating-system user. Give codes only to your own machines and revoke them when unused.

## Table of Contents

- [Use this package](#use-this-package)
- [Security model](#security-model)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

1. **Install and switch on** All-in-one on A and on B.
2. **Choose the relay.** Either let one machine run it (plugin setting `relayServer.enabled`, plus `host`, `port`, TLS files, and `publicUrl`), or run the standalone relay (`npx @api4ward/dsh-aio-relay`, see its README) and enter its address and access key on B's All-in-one page under *External relay*. When A runs the relay and B is the machine to be reached, A's page shows the relay address and, under *Show access key*, the key for B. The address must be one the other machines can reach (a LAN IP or `publicUrl`, not `127.0.0.1`): pairing codes carry it. The page shows whether B is connected.
3. **Pair.** On B's All-in-one page, under *Allow other machines to connect*, enter A's name and issue a pairing code. It is shown once.
4. **Add.** On A's All-in-one page, paste the code under *Add a machine*. B appears with its workspaces.
5. **Operate.** *Open here* shows B's DSH inside A's page; *Open in new tab* opens it at A's `/aio/m/<machine>/`. In A's sessions, the agent can use the `aio_*` tools.

Each machine can be both: issue codes to some machines and add others. One relay serves any number of machines.

| Setting (`aio`) | Default | Meaning |
|:--|:--|:--|
| `machineName` | host name | Name other machines see |
| `relayServer.enabled` | `false` | Run the relay on this machine |
| `relayServer.host` / `port` | `127.0.0.1` / `7400` | Listen address; one concrete IP, never `0.0.0.0` |
| `relayServer.tlsCertFile` / `tlsKeyFile` | empty | PEM files; with them the relay serves `wss://` |
| `relayServer.publicUrl` | empty | Address other machines use, for example `wss://relay.example.com/aio-relay/v1` |
| `allowInsecureTransport` | `false` | Allow plain `ws://` beyond loopback |
| `requestTimeoutMs` | `30000` | Handshake and request limit |
| `maxTransferBytes` | 20 MiB | Largest uploaded or downloaded file |

Tool settings (`tool-aio`): `maxOutputBytes` (65536), `askBeforeChanges` (true), `agentWaitSeconds` (300).

<a id="security-model"></a>
## Security model

- **Nothing is exposed by default.** Without the relay setting or an external relay, the plugin neither listens nor connects anywhere. B's own web interface stays on 127.0.0.1; only its All-in-one channel is reachable, and only through the relay.
- **The relay is untrusted.** Machines authenticate each other with the pairing token through an ephemeral X25519 handshake keyed by the token's SHA-256; frames are AES-256-GCM with replay protection. The relay cannot read, alter, or impersonate; it sees only which addresses are online, who talks to whom, and how much. It can drop traffic.
- **The relay has its own access key**, so strangers cannot register on it. Relays are reached over `wss://`; plain `ws://` is accepted only on loopback unless `allowInsecureTransport` is set. Recommended for anything beyond a trusted LAN: a relay behind TLS (for example Caddy or nginx in front of a `127.0.0.1` relay), or a WireGuard/Tailscale network.
- **Secrets**: B stores only the SHA-256 of each token; A keeps the token and relay key in the DSH credential store (`$DSH_HOME/.credentials.yaml`, next to model API keys). They never appear on the page after the code is shown once, in logs, in Remote results, in tool output, or in session logs.
- **Every request is authenticated**: a channel exists only after the handshake, and revoking a pairing closes its channels immediately.
- On A, `/aio/m/` accepts only A's signed-in browser; A's cookie never leaves A, and B's own sign-in cookie never leaves B.

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-aio](../tool-aio/README.md): seven tools (`aio_machines`, `aio_list_files`, `aio_read_file`, `aio_write_file`, `aio_upload_file`, `aio_download_file`, `aio_ask_agent`). There is no tool that runs commands on another machine; such work is handed to that machine's agent. Nothing else enters the model context.

#### KV Cache effect

The tool list is fixed while the bundle is on; switching it on or off changes the tool definitions once.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- A pairing grants full owner rights on the issuing machine; a read-only or per-workspace pairing is future work.
- B's interface runs under a sub-path of A's origin, so it shares A's browser storage (interface preferences only).
- The machine whose interface is opened must run the web profile; files and agent tasks work with any profile that composes the plugin.
- No relay redundancy, automatic discovery, or direct peer-to-peer path.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Built and tested against DSH 0.2.1-rc.5 in ClaudeWorkspaceDSH. The acceptance run (`plugins/aio/scripts/instances.sh` + `trial.mjs`) starts two DSH instances on one machine with separate homes, in both relay modes.

</details>
