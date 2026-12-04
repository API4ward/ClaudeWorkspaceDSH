# DSH 客户端（Web UI）插件速查

从 DSH 官方文档提炼的浏览器端插件开发参考：`dsh.client` 清单与构建、Slot 注册、设置页、插件预览图、locale 文案、样式规则和 UI 评审清单。Host ↔ Client 调用见 [remote-api.md](remote-api.md)。

来源：[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)

## 1. 客户端插件的入口与 `dsh.client` 清单

- 客户端插件包在 package.json 里声明 `dsh.client`，并在 `exports["./client"]` 导出构建好的 bundle。Host 的 `ctx.clientModules`（`ClientModuleRegistry`）扫描已启用的 Loader entry，找出声明了 `dsh.client` 的包，组成 `window.__DSH_BOOT__` 入口图，并在 `/plugins` 下提供带版本的 combo 脚本。
- `dsh.client` 字段（文档列出的）：
  - `platform: 'web'`（必填）。
  - `inject`：可选，包名依赖边。被依赖行的 factory 必须先到达，本行才 materialize；Cordis 也用同一批边组合 entry。
  - `immediately`：可选，阶段一预取标记，在 module-face 启动时就加载脚本注册 factory。
  - `external`：feature 包可以借它请求 `packages/api/` 下某行的运行时值；不能请求另一个 feature 插件的行。
- 浏览器半边挂在**裸包名**的 Loader 行上。从子路径 export 挂载的行不带半边；一个包拆成多行的 bundle，其浏览器半边留在根行上，根行关闭时该包注册的所有页面一起消失。需要独立于其他行存活的子插件页面，要单独做成一个包。
- 构建：`./client` 文件必须是 client module system 的 lazy-CJS factory 格式（一个脚本，向页面模块加载器注册包名和 `factory(require)`）。产出它的 `clientBundle` tsdown preset 在 `packages/client/tsdown.client.ts`，不在任何发布包里，所以有客户端页面的插件要在 DSH 源码 checkout 内构建（仓库外的包得自己复刻这套构建）。
- `packages/client/*` 包继承 `tsconfig.base.client.json`，并加入 `tsconfig.client.json` 的 `references`（普通包只属于一个 aggregate）。
- 同一包内的 Node 半边和浏览器半边：普通 Client 插件在 Client 构建阶段同时产出 Node loader entry 和浏览器 bundle。

```jsonc
{
  "exports": {
    ".": { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
    "./client": { "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" }
  },
  "dsh": { "client": { "platform": "web", "inject": ["@deepseek-ai/dsh-client-ui-settings"] } }
}
```

- 启动顺序：Host 写入 `WebBootGraph` → 浏览器启动内核建模块系统、预取 `immediately` 行、挂 vendored Cordis Loader、创建每个 entry → Cordis service 注入决定激活（模块图顺序只决定同步 import 能否 materialize）→ roster 稳定且启动审计通过后 `ui-renderer` 调 `renderSlot('root')`。浏览器必需列表上的 entry 不激活会拒绝启动；其他未激活 entry 只打一条 console 警告。
- 激活时声明格式错误或缺 bundle 会聚合成组合错误，fiber 失败。HMR：`dsh-client-hmr` 推送图快照；bundle 重建经 `rebuilt()` 发布，revision 来自 mtime/ctime/size。页面只在 Host 仍是启动时那个 release 时应用新图，否则等刷新。
- 插件顶层 volatile Config 字段会同步到浏览器（去掉 secret），`ctx.config.resolveConfigByPackage<C>(pkg)` 读取其他包的同步 Config；自己的 Config 由 `apply` 收到。

来源：[cookbook/adding-a-settings-card.md](../../DSH/docs/cookbook/adding-a-settings-card.md)、[subsystems/client-modules.md](../../DSH/docs/subsystems/client-modules.md)、[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)、[cookbook/adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)

## 2. 包边界

- feature 插件之间只能 `import type` 共享声明，不能运行时 import 或 re-export 另一个 feature 插件的值。跨包行为走注入的 Cordis service，跨包 UI 走 Slots。
- 共享运行时值要有一个没有 feature 生命周期的窄静态 owner（如 `client/store`、`ui-primitives`、浏览器安全的工具包）。
- feature 专属的分支、字段、概念只能出现在 feature 自己的包里，不进任何共享层。

来源：[subsystems/web-client.md](../../DSH/docs/subsystems/web-client.md)、[defensive-patterns/client-components.md](../../DSH/docs/defensive-patterns/client-components.md)

## 3. Slots：注册与生命周期

- `SlotMap` 是编译期注册表：包通过 declaration merge 声明 key、cardinality、scope、owner props、keyed props 和可选的 slot 级 inject 面。运行时声明是拥有该渲染位置的组件上对应的 `children` 项。往未声明的 slot 注册，或声明一个已被别处拥有的 child，会在插件激活时失败。
- `root` 是唯一内建声明。后代都经声明它的 entry 的 `renderSlot` / `renderSlotChain` prop 渲染。
- 往别的包的 slot 贡献：**必须**用 `ctx.slots.inject(key, () => ctx.slots.register({...}, Component))`。回调在每个声明生命周期内运行一次，owner 收起时其 effect 被移除，owner 重新挂载时再跑。插件 `inject` 至少包含 `'slots'`。
- 注册选项：`name`、`id`（list/hoc 必填）、`key`（keyed）、`order`、`priority`、`scope`、`store`、`inject`、`locale`、`children`、`select`（chain）。

| 轴 | 值 | 含义 |
|---|---|---|
| cardinality | `single` | 一个格子，优先级胜者渲染；不要当追加列表用 |
| cardinality | `list` | 按必填 `id` 寻址，按 `order` 再按注册顺序排列 |
| cardinality | `keyed` | owner 分发 `entryKey`，匹配格子渲染 |
| cardinality | `chain` | 每项提供纯函数 `select(owner)`，首个非 null 的结果渲染并作为 `matched` 传入，否则渲染 owner fallback |
| cardinality | `hoc` | 层层包裹 owner 内容，按 `order` 最低在最外；用 `children` 渲染内层，至多一次；包裹层不能产生自己的盒子（用 `display: contents`） |
| scope | `root` / `session-maybe` / `session` | 根作用域；继承 Provider 绑定但可无 Session；必须有已解析的 Session |

- `priority` 越小越先。`single` 和已被占用的 keyed 格子是**替换点**；追加扩展用新的 list/hoc `id` 或未占用的 key。
- 已知插件常用位置：`main` 是按 key 分发的主区（如 `main[key=conversation]`）；左侧栏有 `sidebar.panellist`（`sidebar.panel.icon` 按 `id`、`size`、`active` 渲染图标）及其 More 菜单 `sidebar.panellist.actions`；右侧栏 tab 由 `ctx.sidebarRightTabs.register({ id, kind, patterns?, priority?, canOpen?, title, keepMounted?, guide? })` 加 keyed slot `sidebar.right.pane.tab`（key = 定义的 `id`，Session scope）组成；会话头部 `conversation.session.header.actions` 等。完整清单、owner props、当前占用者以生成的 Client inspect catalog 为准，运行中可用 `cordis_inspect what:"client"` 查询。

```tsx
export const inject = ['slots']
export function apply(ctx: Context): void {
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register({ name: 'conversation.session.header.actions', id: 'review', order: 100 }, HeaderAction))
}
```

来源：[subsystems/slots.md](../../DSH/docs/subsystems/slots.md)、[subsystems/sidebar-right.md](../../DSH/docs/subsystems/sidebar-right.md)

## 4. 组件输入与组件纪律

- 组件收到的输入及其类型：owner 值和标准 scope 值 `PropsRuntime<K>`；授权子 slot 渲染器 `PropsRenderSlots<S>`；store 的 selector hook 与 action `PropsStore<H>`；注册 `inject` 工厂返回的私有数据/回调/hooks `InjectFace<I>`；`locale` 命名空间对应的 `t`：`PropsLocale<N>`；chain 的 `matched`；hoc 的 `children`。类型要派生，不复制成员。
- 框架标准 hooks（按 scope 提供）：所有 scope 有 `useSessions`、`useSessionStatus`、`useWorkspaces`、`useRemoteAccess`、`usePanelInfo`、`useResource` 等；`session` scope 有 `sessionId`、`useSession`、`useProjection`、`useAccess`、`useConversation`、`useInput`、`useChat` 等。feature 组件不要自造全局标准 prop。
- 注册 `inject` 工厂在 `apply` 世界运行，可闭包注入的 Cordis service，只返回组件需要的数据和回调；返回值里保留的 `hooks: { status }` 接收 `{ getSnapshot, subscribe }` 源，渲染器转成 `useStatus(selector)` prop。
- 组件纪律（defensive rules）：
  - 组件**永远不收 `ctx`**，不读 `observable.value`、不自己 `subscribe` / `useSyncExternalStore`，feature `.tsx` 不 import service 类。
  - props 只传数据和回调，不传 `ReactNode` / `ReactElement` / 返回 JSX 的函数；React 内容经子 slot 组合。
  - 注册的组件是模块顶层的稳定 `function` 声明；内联箭头、render 内定义的组件、`useCallback` 包组件都不行。
  - 保持 prop 身份稳定：每次 render 新建对象、数组、内联回调都会扩散重渲染。observable 的源和快照身份在不变时保持稳定。
  - store 只放共享的视图/交互状态，业务数据留在对象层，设置变更走设置接口。store handle 在 `apply` 里建，注入窄接口而不是整个 store；禁止模块级导出 store handle。持久化用 spec 的 `persist` key。
  - 资源读取走 `useResource<Protocol>(address)`。
  - 不要在 effect 里把 render 派生数据推给父组件；`useLayoutEffect` 只用于确有必要的测量。
  - 状态变化后控件实例和 DOM 节点保持身份；`key` 表达真实身份，可变列表禁止 `key={index}`。
  - UI 域之间只传 JSON 兼容数据和回调。

来源：[subsystems/slots.md](../../DSH/docs/subsystems/slots.md)、[defensive-patterns/client-components.md](../../DSH/docs/defensive-patterns/client-components.md)

## 5. 设置卡片与插件页

- 在插件 Config schema 里把可在线修改的字段标为 volatile：`export interface Config { retries: Volatile<number> }` + `z.number().step(1).min(0).default(3).volatile()`。启动一次操作时读 `.get()`；需要一致快照的请求只取一次。跨字段校验用 `.check()`（在 Host 持久化前运行，不出现在序列化表单 schema 里）。监听 `loader/volatile-update`。
- `role('secret')` 让值不出现在表单响应里；凭据域管理的值用 credential reference。普通（非 volatile）字段不进设置 schema。每个实例要有唯一的 profile entry id。
- 自定义插件配置页从 Plugins 页 owner 拿到 `form.state` 和 `form.mutate(operations, expectedRevision)`；Host 校验完整 Config，经 ConfigEditor 和 volatile HMR 应用。`settings.section` 的条目既出现在 Settings，也出现在 Plugins 页对应 bundle 行或 bundle 页（该行/bundle 没注册自己的 `plugins.row.config` / `plugins.bundle.config` 时）；两处都经 `settings.section.view` Factory 渲染。在 Plugins 页上 `close()` 只返回上一视图，需要离开 Settings 的页面要自己导航。`settings.plugins.tab` 已移除。
- 给别人的插件页添内容：`plugins.detail.actions`（页首控件）、`plugins.detail.badge`（标题旁标签）、`plugins.detail.section`（页面内容下的区块）。每个条目收到 `subject`（`{ kind: 'bundle', pkg }` / `{ kind: 'row', pkg, row }` / `{ kind: 'item', id }`），无话可说时返回 null。
- 其他 Plugins 页位置：`plugins.bundle.config`（按 npm 包名的 bundle 详情配置）、`plugins.bundle.activation`（用户启用后的引导）、`plugins.add.actions`（Add plugin 菜单行，开始动作前先 `onDismiss()`）。
- 内建 namespace 的伴生包：同样的浏览器半边做成只有空 Host `apply` 的客户端包，列入 web 组合的插件名册（`packages/bundle/web-app/cordis.patch.yml`），经 `ctx.configForms.whileServed` 注册进 `plugins.item`，使页面恰在 Host 提供该 namespace 时存在。
- 验证：在 Plugins 改字段并保存，确认 profile patch、下一次消费、插件实例身份不变、重启后恢复；非法值被拒且文件和活值都不变。

来源：[cookbook/adding-a-settings-card.md](../../DSH/docs/cookbook/adding-a-settings-card.md)、[upgrade-guide/v0.2.2-rc.3/settings-section-plugins-page/guide.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/upgrade-guide/v0.2.2-rc.3/settings-section-plugins-page/guide.md)、[subsystems/slots.md](../../DSH/docs/subsystems/slots.md)

## 6. 插件展示元数据与预览图

- 标题和描述写在 `locale/en.json` 的 `meta.title` / `meta.description`，其他语言同字段。package.json 导出 `"./package.json"` 和 `"./locale/*.json"`，`files` 包含 `locale/*.json`。英文用 sentence case，描述讲用户可见行为并以句号结尾。
- 第一方包和插件模板必须提供 `ja.json`、`es.json`、`fr.json`、`de.json`、`ru.json`、`pt.json`，覆盖 `en.json`（或可选 `zh.json`）里出现的每个字段，保留占位符、斜杠命令和 API 字段名。即 8 种语言：en、zh、ja、es、fr、de、ru、pt。子路径资源放 `locale/<subpath>/`，规则相同。
- 回退：标题 locale → `package.json.name`（包根插件）→ Cordis 插件全名；描述 locale → `package.json.description` → 无。
- 图标：包根插件在导出的清单里写顶层 `"icon": "./icon.svg"` 或导出 `./icon`；子路径插件导出自己的 `./<sub>/icon`。SVG/PNG/JPEG/WebP，≤256 KiB，自包含，放进 `files`。
- 详情文档：bundle 可在 locale 里设 `meta.detail`（如 `docs/DETAIL.md` / `docs/DETAIL.zh.md`），必须在包的子目录里，`docs` 列入 `files`（紧跟 locale 资源）。这些详情文档不在双语配对门禁范围内，不需要语言切换行和 `.i18n.yaml`。
- 预览图（可选，0 或 1 张）：`docs/preview.svg` + `docs/preview.zh.svg`，固定 `width="640" height="300" viewBox="0 0 640 300"`；作为 DETAIL 文档的唯一一行 `![…](preview.svg)`。SVG 自包含：不许字体、远程资源、脚本、事件处理、动画、样式表、`text`、`foreignObject`；文字转成路径；`image` 只可内嵌未改动的官方品牌 PNG/JPEG/WebP（base64）。重要内容离边约 32 单位；一张图同时适配亮/暗主题。中英文件必须不同，成对 ≤1 MiB（`scripts/plugin-preview-assets.spec.ts` 检查）。行为说明写在 `meta.description`。
- 验证：`pnpm run verify-package-meta`、`pnpm run check:i18n`；在 Plugin Manager 和 Settings 切换中英文检查标题、描述和回退；预览图在激活前打开，检查加载、位置、亮暗可读性、390 px 宽度下无横向溢出。

来源：[cookbook/adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)、[cookbook/adding-a-plugin-preview.md](../../DSH/docs/cookbook/adding-a-plugin-preview.md)、[i18n/README.md](../../DSH/docs/i18n/README.md)

## 7. UI 文案归 locale 所有

- Slot 注册时给 `locale: '<namespace>'`，组件收到 `t` 函数（类型 `PropsLocale<N>`），界面文字全部经 `t('key')` 输出；显示名之类的本地化文字也走插件自己的 locale 字典，原始数据（如命令文本）与显示名分开保存。
- `pnpm run check:i18n` 同时检查 JSON 元数据和 UI 字典完整性。
- locale 插件内建 `ja`、`es`、`fr`、`de`、`ru`、`pt`，并为 `common`、`settings.locale` 和内建 UI 插件提供字典。插件只为**自己拥有的 namespace** 注册翻译；不要为内建 id 再调用 `ctx.locale.addLanguage(...)`，也不要往内建插件的 namespace 注册字典，否则报重复注册错误。确需方言变体用独立的 BCP 47 id（如 `fr-CA`）。
- 语言回退：文档类资源按语言前缀回退到英文（如 `zh-CN` → `zh` → en）。

来源：[subsystems/slots.md](../../DSH/docs/subsystems/slots.md)、[upgrade-guide/v0.2.1-rc.2/built-in-japanese/guide.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/upgrade-guide/v0.2.1-rc.2/built-in-japanese/guide.md)、[cookbook/adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)、[subsystems/boot.md](../../DSH/docs/subsystems/boot.md)

## 8. README 双语配对

DSH 仓库内的 README 与 `docs/**` 文档必须成对提交：`README.md` + `README.zh.md` + `README.i18n.yaml`（按章节记录哈希）。中文文件 H1 后紧跟 `[English](README.md) | 中文`，英文文件写 `English | [中文](README.zh.md)`。两侧标题层级、列表、表格行列、代码块（逐字节一致）、链接目标一一对应；改任一侧都要在同一 PR 中最小补丁对侧，再 `pnpm run verify-translation-pairing --write <pair>` 重新记录。中文排版：中英文/数字间半角空格、全角标点、并列用顿号、第二人称用「你」；术语以 `i18n/terminology.md` 为准。

来源：[i18n/README.md](../../DSH/docs/i18n/README.md)、[i18n/translation-rules.md](../../DSH/docs/i18n/translation-rules.md)

## 9. 样式规则

- `ui-theme` 拥有 `--dsw-*` 静态刻度、语义别名、排版、动效、阴影、滚动条和明暗偏好。feature 包只消费 `--dsw-alias-*` 语义 token，不定义另一套全局主题；新共享 token 加到 `ui-theme` 的样式表里。
- 组件样式用 CSS Modules + `clsx`，放在组件旁；不引入组件库或 Tailwind。先复用 `ui-primitives` 目录里的控件，视觉差异做成那里的 prop，不另抄一份。
- 禁止在 feature 样式里写字面颜色（hex、颜色函数、`white`、`black`）或引用静态调色板（color-token spec 会拦）。主题选择器不进 feature CSS。inline style 只能传组件局部 custom property，不能编码主题分支或静态值。
- 字号与行高成对，优先用主题排版变量。源码、终端、diff 行按契约不换行，用共享滚动条样式。
- `:hover` 放在 `@media (hover: hover)` 下；selected/expanded/pressed/focus 样式不放进去。无 hover 时操作仍可见或可经显式控件到达；保留键盘焦点可见性和 reduced-motion。触控尺寸用 `(pointer: coarse)`；JS hover 预览用 `(any-hover: hover)` 并忽略触摸进入。
- 圆角按角色选 token：

| 角色 | 尺寸 | 半径 token |
|---|---|---|
| 小细节 | H<20 | `--dsw-radius-xs`（R4） |
| 紧凑控件 | H20–28 | `--dsw-radius-sm`（R8） |
| 标准控件/单行单元 | H32–40 | `--dsw-radius-md`（R12） |
| 大控件/分组内容/代码块与预览卡 | — | `--dsw-radius-lg`（R16） |
| 独立内容卡（设置卡） | — | `--dsw-radius-xl`（R20） |
| 主包围面（对话框、面板、composer） | — | `--dsw-radius-panel`（R28） |

- 不要用 10/14/18/24px 这类局部值。全圆（`50%`、`999px`）必须同规则配 `corner-shape: round`；头像容器和 `img` 都要保持圆形。嵌套：同心内嵌 内R = max(0, 外R − inset)；贴边填充由外层拥有可见圆角（外层 `overflow: hidden`，内按钮 R0）；独立子卡按自身角色选档。标准菜单外 R16 + 4px padding + R12 项；紧凑菜单外 R12 + R8 项。
- 设置卡材质：`border-radius: var(--dsw-radius-xl); border: 0.5px solid var(--dsw-alias-settings-card-stroke); background: var(--dsw-alias-settings-card-fill);`，嵌套编辑器 R16。
- 中性平面边框和分隔线 `0.5px`；虚线和状态色边框保持 1px。浮层（菜单、popover、对话框、面板、浮动按钮）`border: 0` + `box-shadow: var(--dsw-elevation-panel | prominent)`（composer 用 `soft`）；中性边框与 elevation 阴影不能同时用。
- 菜单一律用 `Menu` 或 `MenuSurface`，不覆盖 `--dsw-menu-surface-fill` / `--dsw-menu-backdrop-filter`。模态遮罩不加模糊。可点击链接用 `--dsw-alias-link`、`font-weight: 500`，静止无下划线，hover/focus 时点状下划线。
- 插件样式表里相对 `url()` 指向包内 `src/client/assets/`，构建会改写成包资源 URL；带 fragment/query 的相对文件引用会构建失败。不要在 TSX 里塞 base64 或大段文本。

来源：[web-styling.md](../../DSH/docs/web-styling.md)、[ui-radius.md](../../DSH/docs/ui-radius.md)、[defensive-patterns/client-components.md](../../DSH/docs/defensive-patterns/client-components.md)

## 10. UI 评审清单

按以下顺序判断：对齐与空间分组 → 密度 → 层级 → 状态 → 组件选择 → 图标光学 → 几何。阻塞操作或误导性状态优先于外观问题。

- **范围**：局部文案/图标/颜色/间距改动要看所在页面或弹窗、相邻分组和同角色同轴的远处元素；页面/表单/卡片布局或新页面要整体审查（含滚动和展开内容）；共享组件要追踪所有消费方；全局 token 要覆盖受影响的组件族。
- **对齐**：同角色行共享文字起点和图标中心；按完整图标框而不是绘制像素对齐；hit target 不等于图标框。并列卡片描述首行对齐，不让短描述自己垂直居中；底部操作可单独对齐。行操作出现时标题起点不能移动。
- **分组**：组内间距 < 组间间距；标题离自己的内容比离上一节近；标题与操作簇的间距明显大于簇内间距；重复结构复用同一内部间距。窄容器先整组换行，再考虑截断或缩字号。
- **颜色与层级**：一起传达信息的图标和文字同一前景角色（如搜索放大镜与占位符、子菜单值与箭头）；两主题都比对计算后的颜色和透明度。
- **状态**：选中 + 别行 hover、选中 + 自身 hover、选中 + 键盘焦点、选中 + 禁用、展开 + 菜单打开，每种组合都要可辨认。
- **组件选择**：按交互语义选（导航、开关、复选框、操作按钮不可互换）；卡片只在需要独立摘要/状态/操作时才用。
- **几何**：先分角色和尺寸档，再看父子关系，再看曲线、材质和状态；hover 填充不能改变外轮廓；避免分体按钮内侧缺口。
- **最低检查**：改颜色要看亮暗两种主题；改布局/间距/排版/尺寸要看窄宽度和长内容（含长翻译）；改交互要走受影响路径和状态（loading、错误、禁用、展开、焦点）；断点两侧都要看；保留输入草稿、焦点、关闭方式和主操作可达。
- **交付**：说明改了什么、检查了什么、哪些没检查；区分自动检查、行为测试和人工目视；截图证据存 `.ui-review/`；对比图左前右后、条件一致。GUI PR 按要求附 GIF；测试和 agent 检查不能替代设计/产品审批。

来源：[ui-design-review-cases.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/ui-design-review-cases.md)、[cookbook/reviewing-ui-design.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/cookbook/reviewing-ui-design.md)、[web-styling.md](../../DSH/docs/web-styling.md)
