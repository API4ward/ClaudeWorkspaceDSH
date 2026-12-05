---
description: "多机合一页面：机器与工作区总览、在本机内嵌打开其他机器的 DSH、配对与吊销。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-aio

[English](README.md) | 中文

## 概述

[多机合一](../aio-bundle/README.zh.md) 的浏览器页面：侧栏入口和主区页面，包括已连接的机器（状态、中继、DSH 版本、工作区）、“在这里打开”（在框架里显示另一台机器的完整 DSH 界面）与“新标签页打开”、“添加机器”（配对码用密码框）、“允许其他机器连接”（中继状态、外部中继、已配对机器与吊销、只显示一次的配对码）。只经 `aio` Remote 命名空间与 Host 通信，页面打开时每 20 秒重新检查机器。

## 目录

- [使用方式](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

由 bundle 在 Web 组合中加载；需要 `remote`、`slots`、`locale` 和 Host 服务 `@deepseek-ai/dsh-aio`。文案有中英文。

<a id="model-experience"></a>
## 模型体验

间接地，通过 [dsh-aio](../aio/README.zh.md)：页面只改机器和配对，不改模型读到的任何东西。

#### KV Cache 影响

无。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 页面轮询而不是跟随流。
- 内嵌的界面与本机同源，共用浏览器本地存储。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作备注——点击展开</summary>

在两实例浏览器试跑（`plugins/aio/scripts/trial.mjs`）中验证。

</details>
