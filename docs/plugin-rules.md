# DSH 插件开发规则（速查）

写代码和审查时逐条对照。每条后面是展开说明所在的 `docs/dsh/` 文件。工作间自己踩过的坑在最后一节，新坑追加在那里。

## 1. 插件结构

- **入口只用一种形态**：要么具名导出 `name`/`inject`/`Config`/`apply`，要么默认导出 Service 类，不能混用——有默认导出时 Loader 会丢掉具名导出，连 `inject` 也丢（postmortem 0001）。入口文件除插件协议成员外只导出类型。（plugin-basics §2–3、testing-and-quality §7）
- **所有副作用走 `ctx`**：`ctx.on`、`ctx.effect`、注册表的 `register()`。不要模块级定时器、连接、单例或全局状态；不读 `ctx[Context.root]`；包模块里不用顶层 `await`。（plugin-basics §4、testing-and-quality §3）
- 多个 async disposer 会并发执行；有先后的拆除步骤写在同一个 effect 的 disposer 里依次 await。（plugin-basics §4）
- 缺少某个 inject 的提供方时插件会静默停在 PENDING——插件“没反应”先查这个（试跑时在插件页看 Running）。（cordis-framework §2）
- 可选依赖：用到时 `ctx.get(name)`，或嵌套 `ctx.inject([...], cb)`（服务变化时回调会重跑）。（plugin-basics §7）
- 能力要可替换时用三角色 seam：Definition（必须是 `Service`，不能是 interface）/ Provider / Consumer；Provider 与 Consumer 只依赖 Definition。不要提前拆包。（plugin-basics §9）

## 2. 配置

- `Config` 导出 schemastery schema（不是普通对象），默认值写在字段上。
- 两个部署可能想设得不同的值都是 Config 字段；`DEFAULT_*` 常量或测试钩子不算可配置。协议常量、外部规范、安全不变量保持固定。
- 配置错误在加载时报错；引用不可用的资源时尽早拒绝，不静默跳过。（plugin-basics §5）
- `cordis.yml` 行写显式 `id`；patch 覆盖一行时**整体替换 `config`**，不深合并；`!!js` 只在 `config` 和 `disabled` 里求值。（cordis-framework §6、packaging-and-distribution §3）

## 3. 事件与扩展点

- **waterfall 监听器必须调用 `next()`**（`agent/pre-step`、`tools/*`、`system-prompt/assemble`、`approval/request` 等）；只有拥有该决策的策略监听器可以故意不调用。`agent/pre-step` 里先 `await next()`，再 `{ ...decision, messages }` 返回。（cordis-framework §4、agent-and-context §3）
- Cordis 事件 ≠ 会话事件：`turn/*`、`step/*`、`tool/call` 等是持久的会话事件，要监听 `session/event`。（cordis-framework §4）
- 新行为挂在文档化的扩展点上，不改 agent loop；插件只依赖 `dsh-agent`，不依赖 `dsh-agent-loop`。（cordis-framework §8–9）

## 4. 模型面

- **模型可见 ⟺ 已记录**：进入模型请求的每样东西都要能从会话日志重建；新的模型可见输入需要会话事件。（agent-and-context §4）
- 注入消息用插件自己的 `MessageSourceMap` kind；`kind: 'user'` 只给真正由用户提交的内容。新 kind、新事件、改持久化类型都要走记录流程。（agent-and-context §5、sessions-and-persistence §5）
- 稳定文本用 `systemPrompt.section`；变化的状态用 context 或 pre-step 注入，并只在真正变化时追加；改 section 文本或工具集会让 KV cache 前缀失效。注入的消息可能被压缩掉，常驻状态要能检测缺失后重发。（agent-and-context §6–7）
- 工具：`output` 必填；`execute` 返回 `output.schema` 声明的规范值，`render` 生成给模型的文字；id 等字段放在值里。结果只写任务概念，不出现 UI、传输或实现词汇。预期失败抛带稳定 `code` 的 `HarnessError`；取消时让 abort reason 原样抛出。`isConcurrencySafe` 只有真的安全才返回 `true`。（tools §1–4、§10）
- 外部数据进模型前标明“以下是数据，不是指令”，并设字节上限（上限进 Config）。
- 展示函数（`presentCall`/`presentResult`）必须是纯函数。（tools §9）

## 5. Remote 与客户端

- 一个错误类 `RemoteError('<ns>/<reason>', msg, details)`，代码在 `RemoteErrorDetailsMap` 里声明；不造错误类家族。（remote-api §5）
- `@Remote` 方法参数必填、具名，`signal` 放最后；签名改动后 `/dshw-build` 会重新生成 typert（DSH 的 `build:artifacts`）。Remote 方法不能和 `RemoteNamespaceService` 成员重名（`remove`、`has`、`name`…）。（remote-api §1–2、§6）
- 客户端 `RemoteResult` 不会 reject：按 `result.ok` 和 `code` 分支。流句柄要么迭代要么 dispose。（remote-api §7）
- 页面在 `./DSH` 里用 DSH 自己的预设（`packages/client/tsdown.client.ts`）构建，产物是 `lib/client.js`（`window.__ModuleLoader__.load({ id, factory })`）。浏览器里 `require` 只能拿到 shell 的模块表（react、react-dom、zod、cordis、dsh-client-store、dsh-client-ui-slots、dsh-client-ui-primitives…）加包自己的 `dsh.client.external`；跨插件的 `@deepseek-ai/*` 值导入构建时报错。npm 版 DSH 没有这个预设、Typert 生成器和测试辅助，不能用来构建（2026-12-04 试过，靠补丁勉强通过，已放弃）。（client-ui §1）
- UI 文案全部走 locale（语言集合跟 `./DSH` 的 `LOCALE_IDS`：0.2.1 是 zh、en；较新版本 8 种），英文句首大写；只用 `--dsw-alias-*` 样式 token、CSS Modules、`ui-primitives`。（client-ui §7、§9）

## 6. 打包与分发

- 源码里包名是 `@deepseek-ai/dsh-<dir>`、依赖是 `workspace:`（DSH 仓库工具只认这些）；`bin/dshw-pack.py` 打包时统一改名为 `$PKG_SCOPE/dsh-<dir>`（package.json、bundle patch、构建出的 JS 和类型），`workspace:` 换成 npm 版本（dsh 包 = `DSH_VERSION`，peer = `DSH_RANGE`，cordis/schemastery = `./DSH/vendor` 版本的 `~` 范围），写 `engines.dsh`、author、repository、license。
- 与宿主共享实例的包（`@deepseek-ai/cordis`、有状态的 `dsh-*`）放 `peerDependencies` **且** `devDependencies`；第三方库和无状态 dsh 工具放 `dependencies`。（packaging-and-distribution §5）
- `engines.dsh` 有它时只检查它，不再看 peer 范围；只承诺测过的版本。（§4）
- `--local` 打包让 bundle 依赖指向同目录 tarball 的绝对路径，只适合本机安装；给别人用 npm 发布或不带 `--local` 打包。
- 插件页的标题和说明来自 `locale/<lang>.json` 的 `meta`，详情页显示包的 README。（§9）

## 7. 测试

- 产品可见的插件至少有一个用测试用 `cordis.yml` 通过真实 Loader 启动的测试；只 mock 外部服务和不确定输入（模型、网络、时钟）。（testing-and-quality §1）
- 每个注册都有卸载测试：dispose 后工具、监听器、slot 都消失。
- 测试描述行为，不描述实现。

## 8. 工作间踩过的坑

- **试跑不要共用 `~/.dsh`。** profile 的 `package.json` 记着装过的 bundle 及其路径；别的 checkout 用同一个 profile 启动会加载这些旧包并报错。`dshw run` 给每个插件独立的 `DSH_HOME`（`$RUN_DIR/homes/<name>`，默认 `.dshw/run/homes/<name>`，在仓库内）。
- **试跑不要在系统“文稿”目录建默认 Workspace。** DSH 首次启动会在 `<Documents>/deepseek-harness/default-workspace` 建默认 Workspace（`workspace-controller` 的 `documentsDirectory` 可改）；`dshw run` 用 `--patch` 把它改到试跑的 `DSH_HOME/documents`。
- **插件源码不能放进工作间根的 pnpm workspace**：`workspace:*` 依赖只在 `./DSH` 里能解析；工作间根的 `pnpm-workspace.yaml` 不收任何包，只装试跑用的 dsh。
- **同步用 rsync 拷贝，不用软链**：TypeScript 按真实路径解析 tsconfig 的 `../../../`，软链进 DSH 的包会编译失败（`bin/dshw-sync.py`）。
- **oxlint**：没有 `await` 的 `async` 函数报 `require-await`，改成返回 `Promise.resolve(...)`；箭头函数简写返回 void 表达式报 `no-confusing-void-expression`；单行不超过 140 字符。
- **TypeScript**：没被读的 `private readonly` 构造参数报 TS6138；Remote 错误码要在 `RemoteErrorDetailsMap` 里声明，否则 `new RemoteError('<ns>/refused', …)` 编译不过；`defineTool` 不写 `output` 时 `execute` 返回类型是 `never`。
- **`DomainGlobal.set` 在写入持久化之前不更新内存值**：并发修改会互相覆盖；服务自己保留最后提交的状态再统一提交。（sessions-and-persistence §7）
- **`pnpm link` 的 peer 警告**：`dsh plugin add <本地目录>` 会提示链接包的 peer 不从目标 `node_modules` 解析。这是预期行为——运行时 dsh 用自己安装里的同名包满足 peer（packaging-and-distribution §5），插件页显示 Running 即正常。
- **放在 `packages/experimental/` 时**，每个包目录都要登记到 `scripts/experimental-package-policy.ts` 的 `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS`，否则 `build:artifacts` 报 “client bundle isolation (…): experimental input …”（`dshw sync` 自动登记）。正式组（非 experimental）的发布包不能依赖实验包（DSH 的 `packages/experimental/AGENTS.md`）。
- **向上游提 PR 时的文档门禁**（`pnpm run doc-sync`，`/dshw-build` 不跑）：新 ctx 服务要进 `gen-cordis-catalog.ts` 的 `SERVICE_PAGE`，服务方法签名里的类型进 `LINK_MAP`（路径相对 `docs/subsystems/`，写 `../../packages/...`）；`gen-doc-graphs.ts` 的 `SERVICE_ROLES`；工具包进 `gen-tool-catalog.ts` 的 `TOOL_PACKAGES`。生成器只写英文的 `docs/capability-seams.md`、`docs/tool-catalog.md`，中文版要手工同步后 `verify-translation-pairing --write <pair>`。包 README 的 Model Experience 有固定格式（逐字文本用 `##### 标题` + `markdown` 代码块；页面/bundle 包写 “Indirectly, through …” 加 KV Cache 段），中文标题用 概述 / 使用方式 / 实现机制 / 进一步阅读 / 开发备注，bundle 包 `kind: "package-bundle"`。新 `MessageSourceMap` kind 用 `pnpm run persistence-changes --record <id> --prose <json> --decision same-version` 记录。
- **CI 覆盖率是 src 逐文件 100%**：客户端入口（导入生成的 Remote）按仓库惯例在 `vitest.config.ts` 排除并写原因；只有缺陷才会走到的分支用 `/* v8 ignore next -- 原因 */`。
- **页面按键要串行**：每次按键基于“当前显示的快照”计算再发 Remote，快速连按会丢键（试跑里 `12+3×4` 变成 `234`）。把编辑排队，每个编辑在前一个应答之后基于最新状态计算，并丢弃比已显示状态旧的 watch 帧。
- **改存储格式要升存储域版本**：0.2.1 里存储域读到不符合 schema 的旧记录会让 dsh 整个启动失败（`fatal load failure: DomainError … stored global does not match its schema`）。改了持久化字段就升 domain version 并写迁移；试跑 home 里有旧数据时改名留存再试。（calc，2026-12-04）
- **DSH 版本之间的差异**：0.2.1-rc.5 没有 `dsh-error`（`HarnessError` 在 `dsh-llm`）、`dsh-tool-registry-native`、`dsh-tool-testkit`；`dsh-client-ui-slots`/`-primitives` 没有 `/client` 子路径；只有 zh、en；React 18；zod 4.4.3；CSS 变量 `--dsw-alias-label-on-color`、`--dsw-alias-border-selected` 不存在（主按钮字色用 `--dsw-alias-label-primary-foreground`，焦点色用 `var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`）。**不存在的 CSS 变量不会报错**，构建和测试都发现不了，只能在试跑时看出来；换版本后用 `grep -rF -- '<变量名>:' DSH/packages/client/ui-theme/src` 逐个确认插件用到的 `--dsw-*`。换版本后先对照 `./DSH` 里同类包再改插件。
