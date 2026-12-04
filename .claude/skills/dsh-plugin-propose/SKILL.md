---
name: dsh-plugin-propose
description: Use for a DSH plugin's proposal and design — after /dshw-create generated the skeleton, or when a plugin waits at the G1 (scope) or G2 (design) gate — fills DESIGN.md and stops at each gate for the user.
---

# 提案与设计（G1 / G2）

关卡由用户决定：G1 = 做不做、范围；G2 = 设计通过。到关卡处停下来问，不替用户过关。骨架由 `/dshw-create`（`bin/dshw new`）生成；只改 `plugins/<working>/`。

## 1. 提案（G1）

1. 填 DESIGN.md 第 1–2 节：背景与目标、做 / 不做。
2. 包组合写进第 4.1 节（host / tool / client / bundle，各自为什么需要）。要增删包：`bin/dshw set <name> KINDS "host client bundle"`，新包从 `templates/packages/<kind>/` 照着 `bin/dshw new` 的方式补（或删掉 `packages/<dir>`）。
3. 有外部 issue 时 `bin/dshw set <name> TICKET <url>`。
4. ⏸ **G1**：三五行说明问题、范围、包组合。通过后 `bin/dshw set <name> STATUS design`。

## 2. 设计（G2）

1. 查扩展点：`dsh-extension-points`；问题多时并行派 2–3 个 `dsh-explorer` 子代理，每个一个具体问题，范围限定在 `./DSH`。
2. 逐节写满 DESIGN.md，清掉 `TODO(G2)`，对照 `docs/plugin-rules.md`：
   - 模型看到什么（工具规范值与措辞、上下文注入方式、字节上限、KV cache 影响）；
   - 持久化（新会话事件、`MessageSourceMap` kind、存储域及其版本）——任何一项都要走记录流程；
   - 兼容性：`engines.dsh` 写 `DSH_RANGE`（`bin/dshw config`），只承诺测过的版本；
   - 验收标准写成试跑时能逐条勾的句子。
3. ⏸ **G2**：给出 DESIGN.md 路径和需要用户拍板的点。通过后 `bin/dshw set <name> STATUS dev`，进入 `dsh-plugin-implement`。

小插件用户可以在 G1 时免设计文档；这时 DESIGN.md 只写第 1、4.1、7 节。
