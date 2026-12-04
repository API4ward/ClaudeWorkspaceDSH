---
name: dshw-help
description: Explain how to use this DSH plugin workspace — the /dshw-create, /dshw-resume, /dshw-build, /dshw-help workflow, settings, where things live — and show the current settings and working plugin. Use when the user runs /dshw-help or asks how this workspace works.
argument-hint: "[topic]"
disable-model-invocation: true
---

# /dshw-help — 使用指南

参数：`$ARGUMENTS`（可选的主题，如 `build`、`发布`、`版本`）。

1. 读 `docs/guide.md`（完整指南）。问的是 DSH 基本概念（会话、工具、slot、bundle 等）时读 `docs/cheatsheet.md`，并告诉用户可以打开它看带标注的截图。
2. 运行 `bin/dshw config` 和 `bin/dshw list`，了解当前设置、working plugin 和已有插件。
3. 回答：
   - 没有主题：用十几行讲清流程（设置 → `/dshw-create` 或 `/dshw-resume` → 设计 → 实现 → `/dshw-build` → 试跑 → 发布），附当前状态（DSH 版本、包所有者是否已确认、working plugin），以及用户下一步该做什么。
   - 有主题：只讲 `docs/guide.md` 里对应的部分，需要时引用 `docs/plugin-rules.md` 或 `docs/dsh/`。
4. 不改任何文件。
