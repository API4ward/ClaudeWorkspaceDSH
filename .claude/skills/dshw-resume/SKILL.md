---
name: dshw-resume
description: Re-enter development mode on an existing DSH plugin in this workspace and summarize where it stands. Use when the user runs /dshw-resume <plugin> or asks to continue working on a plugin.
argument-hint: <plugin>
disable-model-invocation: true
---

# /dshw-resume — 继续开发一个插件

参数：`$ARGUMENTS`（插件名）。没给时运行 `bin/dshw list`，用 AskUserQuestion 让用户选。

1. 进入开发模式：

   ```sh
   bin/dshw use <plugin>
   bin/dshw status
   bin/dshw dsh status
   ```

   `use` 把它设为 working plugin；之后代码只改 `plugins/<plugin>/`。

2. 了解现状（只读，不改）：
   - `plugins/<plugin>/plugin.env`（包、STATUS、端口、版本）；
   - `plugins/<plugin>/DESIGN.md` 第 2 节（范围）与第 7 节（验收标准，哪些已勾）；
   - `plugins/<plugin>/NOTES.md` 最后一两节（上次做到哪、遗留问题）。

3. 检查环境：
   - `bin/dshw config --check` 失败 → 提醒用户先确认 DSH 版本与包所有者（见 `/dshw-create` 第 1 步）。
   - `./DSH` 缺失或版本与 `DSH_VERSION` 不符 → `bin/dshw dsh fetch`。
   - `plugins/<plugin>/dist/` 下只有别的 DSH 版本目录 → 说明上次是按那个版本构建的，这次需要 `/dshw-build`。

4. 向用户报告（几行）：插件是什么、状态、上次进展与遗留、按什么 DSH 版本构建、建议的下一步（通常是 `/dshw-build` 或继续某个验收项）。不要自动开始改代码，等用户指示。
