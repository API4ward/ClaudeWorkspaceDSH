---
description: "Calculator tools: calc_read and calc_set_expression let agents read and replace the calculator app's expression."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-calc

English | [中文](README.zh.md)

## Summary

This function plugin gives every Agent two tools over the [calculator service](../calc/README.md): `calc_read` and `calc_set_expression`. It is separate from the service so a deployment can keep the page and the `@calc` mention while withholding write access from agents: drop the `tool-calc` row from the bundle.

## Table of Contents

- [Use this package](#use-this-package)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The [calculator bundle](../calc-bundle/README.md) loads it. It needs `tools` and `calc` and takes no configuration. `calc_set_expression` records an expression with a value in the calculator history, like the page's `=`; the change appears on the page at once.

-----

<a id="further-exploration"></a>
## Further Exploration

- [Calculator service](../calc/README.md) — expressions, errors, and the `@calc` mention.
- [Tool authoring reference](../../../docs/cookbook/adding-a-tool.md) — the tool contract both tools follow.

-----

<a id="model-experience"></a>
## Model Experience

### The calculator tools

#### What the model sees

Every Agent's tool list contains `calc_read` (no parameters) and `calc_set_expression` (`expression`, required). Both return the calculator as text like the one below. An empty calculator shows `Expression: (empty)`; an expression without a value shows `Error: <reason>` instead of `Result` and is still set. An expression longer than the service's `maxExpressionLength` returns an error result.

##### Result text

```markdown
Expression: (2+3)*7
Result: 35
```

#### Token effect

The two definitions add about 180 tokens to every request; each result is about 15 tokens plus the expression.

#### KV Cache effect

The definitions are prefix-stable while the plugin is loaded; loading or unloading it changes the tool list once. Results append.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tools are offered to every Agent; there is no per-Session opt-in.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`tests/tools.spec.ts` boots the service and this plugin from a cordis.yml through the real Loader over JSON storage, calls both tools with `executeToolFixture`, restarts, and disposes the tool entry to check that the tools go away.

</details>
