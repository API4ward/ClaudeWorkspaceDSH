---
description: "计算器页面：四则运算键盘、历史、实时显示 agent 的修改，以及 @calc 选择行。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-calc

[English](README.md) | 中文

## 概述

这个 Client 插件在侧栏加入 **计算器**。页面显示[计算器服务](../calc/README.zh.md)的算式和结果、键盘（`0`–`9`、`.`、`+ − × ÷`、括号、`±`、`%`、退格、清除、`=`）以及历史。它跟随服务的 `watch` 流，所以 agent 的修改会立即出现并标明来自 agent。它还在输入框的 `@` 菜单里加一行 `@calc`，选中后插入 `@calc `。

## 目录

- [使用方式](#use-this-package)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

[计算器 bundle](../calc-bundle/README.zh.md) 会把它和服务一起加载。每次按键都把新算式发到 Host；`=` 还会把它记入历史，之后按数字开始新算式，按运算符从结果继续。计算器获得焦点时也可以用键盘：数字、运算符、括号、`%`、`Enter` 或 `=`、`Backspace` 和 `Escape`。点击历史条目恢复其算式。

-----

<a id="further-exploration"></a>
## 进一步阅读

- [计算器服务](../calc/README.zh.md)——本页面调用的 Remote 命名空间。
- [输入触发约定](../../client/ui-input-trigger/README.zh.md)——本页面注册的 `@` 菜单来源。

-----

<a id="model-experience"></a>
## 模型体验

间接通过[计算器服务](../calc/README.zh.md#model-experience)影响模型：它为选择行插入的 `@calc` 提及附加上下文。

#### KV Cache 影响

页面和选择行自身不增加请求文本；提及上下文由计算器服务负责。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 侧栏图标是包内绘制的占位图形；正式图标需要设计师批准。
- 显示区只读：算式通过按键或键盘输入，不能作为文本编辑。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作背景——点击展开</summary>

`tests/calc-page.client.spec.tsx` 在 jsdom 下渲染页面；`tests/keypad.client.spec.ts` 和 `tests/mention-source.client.spec.ts` 覆盖按键逻辑和选择行。

</details>
