# @api4ward/dsh-aio-relay

The relay of [All-in-one](https://github.com/API4ward/ClaudeWorkspaceDSH): DSH machines connect out to it over WebSocket and it forwards frames between them. It does not need DSH, stores nothing, and cannot read what it forwards: machines encrypt end to end and authenticate each other with their pairing tokens, which the relay never sees. Its only secret is its own **access key**, which keeps strangers from registering.

## Run

```sh
npx @api4ward/dsh-aio-relay --port 7400 --key-file ./relay.key
# or: AIO_RELAY_KEY=… npx @api4ward/dsh-aio-relay --host 127.0.0.1 --port 7400
```

| Option | Default | Meaning |
|:--|:--|:--|
| `--host <ip>` | `127.0.0.1` | Listen address. `0.0.0.0` needs TLS or `--allow-insecure` |
| `--port <n>` | `7400` | Port |
| `--key-file <file>` | — | Access key file; created (mode 0600) with a fresh key when missing |
| `--tls-cert`, `--tls-key` | — | PEM files; the relay then serves `wss://` |
| `--allow-insecure` | off | Plain `ws://` on a non-loopback address (content stays encrypted, the access key does not) |

The key is read from `AIO_RELAY_KEY` first. Without a key, a new one is generated and printed once. Machines use `wss://<host>[:port]/aio-relay/v1` plus the key (DSH → All-in-one page → *External relay*, or the plugin's own relay settings). `GET /aio-relay/v1/health` answers `ok`.

## Liveness

The relay pings every machine every 30 s. A machine counts as alive while it answers, sends anything, or keeps taking the data queued to it (on a slow link a ping waits behind that data); one that shows none of these for two checks in a row (about 60–90 s) is dropped, and the log says why (`no answer to pings for 60 s` or `closed by the client (code …)`). Machines in turn reconnect when they hear nothing from the relay for 100 s.

## Deploy on a public server

Keep the relay on loopback and terminate TLS in front of it, for example with Caddy:

```
relay.example.com {
  reverse_proxy 127.0.0.1:7400
}
```

Then run `dsh-aio-relay --host 127.0.0.1 --port 7400 --key-file /etc/dsh-aio-relay.key` under a service manager, and give machines `wss://relay.example.com/aio-relay/v1` with the key. For a self-signed certificate, start DSH with `NODE_EXTRA_CA_CERTS=<ca.pem>`.

## What the relay sees

Which machine addresses are online, which talk to each other, when, and how much. Not file contents, prompts, answers, tokens, or anything else inside the channel. A malicious relay can drop or delay traffic; it cannot read, alter, replay, or impersonate.
