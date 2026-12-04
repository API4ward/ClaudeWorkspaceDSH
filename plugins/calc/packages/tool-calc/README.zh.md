---
description: "计算器工具：calc_read 与 calc_set_expression 让 agent 读取和替换计算器 app 的算式。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-calc

[English](README.md) | 中文

## 概述

这个函数插件在[计算器服务](../calc/README.zh.md)之上给每个 Agent 两个工具：`calc_read` 和 `calc_set_expression`。它与服务分开，部署可以保留页面和 `@calc` 提及而不给 agent 写权限：从 bundle 里去掉 `tool-calc` 行即可。

## 目录

- [使用方式](#use-this-package)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用方式

[计算器 bundle](../calc-bundle/README.zh.md) 会加载它。它需要 `tools` 和 `calc`，没有配置。`calc_set_expression` 像页面的 `=` 一样把有值的算式记入计算器历史；页面立即显示改动。

-----

<a id="further-exploration"></a>
## 进一步阅读

- [计算器服务](../calc/README.zh.md)——算式、错误和 `@calc` 提及。
- [工具编写参考](../../../docs/cookbook/adding-a-tool.zh.md)——两个工具遵循的工具约定。

-----

<a id="model-experience"></a>
## 模型体验

### 计算器工具

#### 模型看到什么

每个 Agent 的工具列表包含 `calc_read`（无参数）和 `calc_set_expression`（`expression`，必填）。两者都以如下文本返回计算器。空计算器显示 `Expression: (empty)`；没有值的算式用 `Error: <原因>` 代替 `Result`，但仍会被设置。超过服务 `maxExpressionLength` 的算式返回错误结果。

##### 结果文本

```markdown
Expression: (2+3)*7
Result: 35
```

#### Token 影响

两个定义给每次请求增加约 180 个 token；每个结果约 15 个 token 加上算式。

#### KV Cache 影响

插件加载期间定义保持前缀稳定；加载或卸载会让工具列表变化一次。结果只追加。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 工具提供给每个 Agent；没有按会话启用的选项。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作背景——点击展开</summary>

`tests/tools.spec.ts` 通过真实 Loader 从 cordis.yml 在 JSON 存储上启动服务和本插件，用 `executeToolFixture` 调用两个工具、重启，并卸载工具条目以确认工具消失。

</details>
