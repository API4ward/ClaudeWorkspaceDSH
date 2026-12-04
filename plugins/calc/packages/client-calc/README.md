---
description: "Calculator page: a keypad for the four basic operations over the calculator app, with history, live agent changes, and the @calc picker row."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-calc

English | [中文](README.zh.md)

## Summary

This Client plugin adds **Calculator** to the sidebar. The page shows the [calculator service](../calc/README.md)'s expression and result, a keypad (`0`–`9`, `.`, `+ − × ÷`, parentheses, `±`, `%`, backspace, clear, `=`), and the history. It follows the service's `watch` stream, so a change an agent makes appears at once and is marked as the agent's. It also adds an `@calc` row to the composer's `@` menu; picking it inserts `@calc `.

## Table of Contents

- [Use this package](#use-this-package)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The [calculator bundle](../calc-bundle/README.md) loads it with the service. Every key press sends the new expression to the Host; `=` also records it in the history, after which a digit starts a new expression and an operator continues from the result. With the calculator focused, the keyboard works too: digits, operators, parentheses, `%`, `Enter` or `=`, `Backspace`, and `Escape`. Clicking a history entry restores its expression.

-----

<a id="further-exploration"></a>
## Further Exploration

- [Calculator service](../calc/README.md) — the Remote namespace this page calls.
- [Input trigger contract](../../client/ui-input-trigger/README.md) — the `@` menu source this page registers.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [calculator service](../calc/README.md#model-experience), which adds the context of an `@calc` mention that the picker row inserts.

#### KV Cache effect

The page and the picker row add no request text of their own; the calculator service owns the mention context.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The sidebar glyph is a placeholder drawn in the package; an official icon needs designer approval.
- The display is read-only: expressions are entered with the keypad or the keyboard, not edited as text.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`tests/calc-page.client.spec.tsx` renders the page under jsdom; `tests/keypad.client.spec.ts` and `tests/mention-source.client.spec.ts` cover the key logic and the picker row.

</details>
