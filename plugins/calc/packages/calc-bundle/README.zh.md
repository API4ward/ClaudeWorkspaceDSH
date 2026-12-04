---
description: "计算器 bundle：插件页里加载计算器服务、工具和页面的开关。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-calc-bundle

[English](README.md) | 中文

## 概述

这个 bundle 是 **插件** 里的 **计算器** 开关。打开后插入三行：[计算器服务](../calc/README.zh.md)（`id: calc`）、[计算器工具](../tool-calc/README.zh.md)（`id: tool-calc`）和[计算器页面](../client-calc/README.zh.md)（`id: client-calc`）。默认关闭。

## 目录

- [使用方式](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

打开 **插件**，打开 **计算器**。只要页面和 `@calc`、不要工具时，在 profile patch 里用 `disabled: true` 覆盖 `tool-calc` 行。

-----

<a id="model-experience"></a>
## 模型体验

间接通过它加载的[计算器服务](../calc/README.zh.md#model-experience)和[计算器工具](../tool-calc/README.zh.md#model-experience)影响模型。

#### KV Cache 影响

组合包本身不增加文本，请求内容与前缀复用由加载的包负责。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 开关同时加载页面、提及和工具；只要其中一部分需要 profile patch。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作背景——点击展开</summary>

无。

</details>
