---
description: "Calculator bundle: the Plugins switch that loads the calculator service, its tools, and its page."
kind: "package-bundle"
---

# @deepseek-ai/dsh-calc-bundle

English | [中文](README.zh.md)

## Summary

This bundle is the **Calculator** switch in **Plugins**. Switched on, it inserts three rows: the [calculator service](../calc/README.md) (`id: calc`), the [calculator tools](../tool-calc/README.md) (`id: tool-calc`), and the [calculator page](../client-calc/README.md) (`id: client-calc`). It ships switched off.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Open **Plugins** and switch on **Calculator**. To keep the page and `@calc` but not the tools, override the `tool-calc` row in a profile patch with `disabled: true`.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [calculator service](../calc/README.md#model-experience) and the [calculator tools](../tool-calc/README.md#model-experience) it loads.

#### KV Cache effect

The bundle adds no text of its own; the loaded packages own request content and prefix reuse.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The switch loads the page, the mention, and the tools together; keeping only some of them needs a profile patch.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
