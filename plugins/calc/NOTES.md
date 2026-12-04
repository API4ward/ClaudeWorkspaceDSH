# 计算器 开发记录

按日期追加：决定、踩坑、待办、试跑结果。通用的经验整理进 `docs/plugin-rules.md`。

calc 是本工作间的示例插件。下面只记现行流程（在 `./DSH` 里构建）下仍然有用的内容；更早的尝试在 git 历史里。

## 2026-12-03 设计与实现

- G1/G2 通过：experimental 组，4 个包（`calc`、`tool-calc`、`client-calc`、`calc-bundle`）；状态全局一份。`@calc` 注入用合法的 `ContextForm` 值 `snapshot`。
- 试跑发现并修复：快速连按丢键（每次按键基于尚未刷新的快照计算）。改为 `CalcSource.edit` 串行排队、每次基于上一个应答后的状态。
- 审查（子代理）后修复：
  - 括号嵌套上限 100、一元符号改循环（原先深嵌套会栈溢出）；支持指数写法。
  - 修改串行执行、写入成功后才发布；新增 `revision` 给页面排序，丢弃过期的应答和流帧。
  - 服务停止后拒绝修改（`unavailable`）；`clearHistory` 也进编辑队列。
  - `CalcError` 不从入口导出；`@calc` 上下文去掉工具提示行；工具描述去掉 UI 词。
  - 应答不再把断开的流状态改回 ready；`±` 只在括号配对时去壳；agent 改过算式后按数字不再清空它。

## 2026-12-03 适配 DSH 0.2.1-rc.5

模板和最初的实现按 DSH 主干写，0.2.1-rc.5 上要改这些（也记在 `docs/plugin-rules.md` §8）：

- `HarnessError` 来自 `@deepseek-ai/dsh-llm`（0.2.1 没有 `dsh-error` 包）。
- zod 用 4.4.3（与 storage-domain 一致，4.6.6 类型不兼容）；React 18。
- `dsh-client-ui-slots` / `dsh-client-ui-primitives` 没有 `/client` 子路径。
- locale 只有 zh、en。
- 测试：没有 `tool-registry-native` / `tool-testkit`，用 `ctx.tools.execute` / `ctx.tools.executionMode`；Agent fixture 没有 `model`；client-test-runtime 没有 responsiveHooks/themeHooks/contextMenuHook。
- 0.2.1 的客户端打包要求实验包身份，所以要登记 `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS`（`bin/dshw sync` 自动做）。

## 2026-12-04 现行流程验证

- `bin/dshw build calc`：同步进 `./DSH` 并登记 → `build:artifacts` → vitest 9 个文件 44 个测试 → oxlint → 打包到 `dist/dsh-0.2.1-rc.5/`（`@api4ward/dsh-*` 四个 tarball）。首次安装 + 全量构建约 1.5 分钟，增量约 25 秒。
- `bin/dshw run calc`：npm dsh 0.2.1-rc.5，`~/.dsh-dev/homes/calc`，端口 3100。插件页 3 running；页面 `12+3×4 = 24` 进历史，`1÷0` 显示除零错误；`@ca` 出现 Calculator 项。
- 同一组 tarball 也装进过 npm dsh 0.2.2-rc.5（在 `engines.dsh` 范围内），`(1.5−0.5)÷4 = 0.25`。
- 踩坑：存储域 schema 不符是 dsh 启动时的致命错误。早期版本存的数据没有 `revision`，导致启动失败；旧 home 改名为 `~/.dsh-dev/homes/calc.2026-12-03.bak`。以后改持久化字段要升 domain version 并写迁移。

## 2026-12-04 修复：等号键看不见

- 做 cheat sheet 截图时发现“=”键是一块黑色，看不到字。原因是 `.eq` 的字色用了主干才有的 `--dsw-alias-label-on-color`，0.2.1 里不存在，回退成深色字。改用 `--dsw-alias-label-primary-foreground`（0.2.1 `Button` 主按钮用的）。
- 同类问题：`--dsw-alias-border-selected` 在 0.2.1 也不存在（聚焦框无色），改为 `var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`。
- 重新 `bin/dshw build calc`：44 个测试通过；截图确认“=”可见。

## 2026-12-04 查明：第一次点侧栏不切换

- 不是插件的问题。试跑 home 里没有 API key 时，dsh 启动后弹出 “Get started”（登录 / 添加 API Key）对话框；它的遮罩盖住侧栏，第一次点击只是关掉对话框。
- 验证：Playwright 点击被遮罩 `_mask_*` 拦截；带 `DEEPSEEK_API_KEY`（模拟模型）启动后没有对话框，页面加载后立即点“计算器”就能切换。
- 试跑时要么配好 key，要么先关掉对话框。

## 2026-12-04 真实模型试跑

- 用户用自己的 DeepSeek key 试跑过 `@calc` 和 agent 改算式（第 7 节第 2、3 条），通过。
- npm 用用户账号 `api4ward` 发布，`@api4ward` 是用户 scope，不需要组织。

## 2026-12-04 发布 0.1.0

- 发布仓库 https://github.com/API4ward/dsh-calc（topic dsh-plugin、deepseek-harness），Release v0.1.0 附 `api4ward-dsh-calc-bundle-0.1.0.tgz`。
- 市场条目已生成：`market/API4ward__dsh-calc--packages-calc-bundle.yml`；仓库 2026-12-05 11:15 UTC 满 1 天后才能提 PR。
- npm：`npm publish` 被拒（E403），账号 `api4ward` 没开 2FA。开 2FA 后由用户发布四个包（先 calc、tool-calc、client-calc，最后 calc-bundle）。
