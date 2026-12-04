---
name: dsh-plugin-test
description: Use when writing or running tests for a DSH plugin — tool tests, unload tests, Loader composition tests, scripted-model tests, client jsdom tests — which run inside ./DSH via dshw check.
---

# 测试

规则与层级见 `docs/dsh/testing-and-quality.md`。测试在 `plugins/<w>/packages/<dir>/tests/`，同步进 `./DSH` 后用 DSH 的 vitest 配置运行，所以可以用 DSH 仓库里的测试辅助（相对路径引用 `../../../core/agent-loop/tests/...` 等，路径以 `./DSH/packages/<group>/<dir>` 为起点）。

## 要有的测试

| 测试 | 怎么写（照 `./DSH` 当前版本的同类包） |
|:--|:--|
| 工具行为 | `mountAgentLoopTestDependencies(ctx)` → `ctx.plugin(...)` → 执行工具（新版本有 `dsh-tool-testkit` 的 `executeToolFixture`；0.2.1 用 `ctx.tools.execute`） |
| 卸载 | `fiber.dispose()` 后工具 / 监听器 / slot 都消失 |
| 配置 | 默认值、非法配置在加载时报错 |
| Loader 组合 | 测试用 `cordis.yml` 通过真实 Loader 启动（产品可见插件必需） |
| 模型交互 | DSH 的 `MockAdapter`、录制快照 |
| 外部服务 | `vi.stubGlobal('fetch', …)`；时间用假定时器 |
| 页面 | `*.client.spec.tsx`，`// @vitest-environment jsdom`，`dsh-client-test-runtime` 的辅助，store 更新包在 `act()` 里 |

## 跑哪些检查

- 日常：`bin/dshw sync && bin/dshw check`（本插件的包：vitest + oxlint）。完整：`/dshw-build`。
- 交付前：`bin/dshw check --full`（再 typecheck、build:check）。
- 不跑 DSH 全量测试。失败先 `bin/dshw status`、`bin/dshw doctor` 看是否没同步或没登记。
