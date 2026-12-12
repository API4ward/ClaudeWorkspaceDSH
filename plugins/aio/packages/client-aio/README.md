---
description: "All-in-one page: machines and their workspaces, other machines' DSH opened inside this one, pairing and revocation."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-aio

English | [中文](README.zh.md)

## Summary

The browser page of [All-in-one](../aio-bundle/README.md): a sidebar entry and a main-panel page with the connected machines (status, relay, DSH version, workspaces), *Open here* (another machine's full DSH interface in a frame) and *Open in new tab*, *Add a machine* (pairing code in a password field), and *Allow other machines to connect* (relay status, external relay, paired machines with revocation, pairing codes shown once). It talks to the Host only through the `aio` Remote namespace and re-checks machines every 20 seconds while open.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Loaded by the bundle in Web compositions; needs `remote`, `slots`, `locale`, and the Host service `@deepseek-ai/dsh-aio`. Copy is in Chinese and English.

<a id="model-experience"></a>
## Model Experience

Indirectly, through [dsh-aio](../aio/README.md): the page changes only machines and pairings, nothing the model reads.

#### KV Cache effect

None.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The page polls instead of following a stream.
- The framed interface shares this origin's browser storage.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Verified in the two-instance browser trial (`plugins/aio/scripts/trial.mjs`).

</details>
