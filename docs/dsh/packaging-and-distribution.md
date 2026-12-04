# DSH 插件打包与分发

本文浓缩 DSH 官方文档中关于 bundle / profile、安装、层顺序、依赖声明、git/npm/tarball 分发、插件索引以及仓内（in-tree）包清单的规则。两种开发模式：

- **out-of-tree**：插件是独立 npm 包（bundle），依赖已发布的 `@deepseek-ai/*`（peer + dev），用 `dsh plugin --profile <p> add ./dir` 装进 profile。
- **in-tree**：包放在 DSH 源码 checkout 的 `packages/<group>/<pkg>/` 下（需要 client 页面或向上游贡献时）。

> **本工作间的做法**：两者结合。源码按 in-tree 约定写，同步进 `./DSH` 用 DSH 自己的工具链构建（npm 版 DSH 缺页面 bundle 预设、Typert 生成器和测试辅助，不能构建）；`bin/dshw pack` 再把产物改名为 `$PKG_SCOPE/dsh-*`、`workspace:` 换成 npm 版本，作为 out-of-tree 包用 tarball 或 npm 分发。下面第 2–9 节（安装、依赖放置、`engines.dsh`、分发）适用于打包后的产物；第 10 节适用于 `./DSH` 里的源码。

## 1. 两个概念、两种清单

- **bundle**：一个 npm 包，`package.json` 里声明 `dsh.bundle`，回答"这个包贡献什么"——一个 patch 文件（插入/覆盖插件行）。
- **profile**：`$DSH_HOME/profiles/<name>` 目录，`package.json` 里声明 `dsh.profile`，回答"哪些 bundle、按什么顺序组成一次可运行组合"。
- bundle 是作者编写和分发的东西；profile 是用户用 `dsh --profile <name>` 启动的东西。**没有东西同时是两者。**

### bundle 清单

最小目录：`package.json`（声明 `dsh.bundle`）+ `cordis.patch.yml`（层）+ `index.js`（patch 行引用的插件模块）。

```json
{
  "name": "dsh-hello-plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "index.js",
  "files": ["index.js", "cordis.patch.yml"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

```yaml
- insert:
    - id: hello
      name: dsh-hello-plugin   # 按包名引用，而不是 --patch 里那种相对源码路径
```

要点：

- bundle patch 中的插件行用**包名**（或 `包名/子路径`）引用，靠 Node 解析找到已安装代码；`--patch` overlay 才用相对路径。
- `patch` 也可以是有序列表，如 `["./base.patch.yml", "./web.patch.yml"]`：按顺序作为**一个**层应用；每个文件里的相对插件路径相对于该文件解析。
- 没有 `dsh.bundle` 的包仍能安装，但只是普通依赖：`dsh plugin` 打印警告且不激活任何层。用于"被插件包 import 的库"，而非用户启用的插件。
- 插件入口形态（Loader 四件套 `name`/`inject`/`Config`/`apply`，或 default export 一个 service 类，二者不可混用）见 testing-and-quality.md 的防御规则。

### profile 清单

profile 目录有两个文件：

- `package.json`：profile 的 out-of-tree 插件依赖（由 pnpm 管理）+ `dsh.profile.bundles` 有序列表。
- `cordis.patch.yml`：用户自己的 patch 层，在所有 bundle 层之后应用。

profile 清单**不手写**：`dsh --profile <name> --from-default-profile <template>` 从内置模板创建/重置（会替换已存在的自定义 profile），`dsh plugin` 创建以 base 为底的 profile 并维护其 bundle 列表。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)、[cli-help.md](../../DSH/docs/cli-help.md)、[upgrade-guide/v0.2.1-alpha.2/from-default-profile-replaces-target](../../DSH/docs/upgrade-guide/v0.2.1-alpha.2/from-default-profile-replaces-target/guide.md)

## 2. 安装 / 移除（out-of-tree 主流程）

`dsh plugin --profile <name> <pnpm-args...>` 把剩余参数原样转发给 profile 目录里的 pnpm，所有 pnpm 动词都可用（`add`、`remove`、`why`…）。

```sh
dsh plugin --profile demo add ./hello-plugin     # 链接本地 checkout
dsh --profile demo --dump-config                 # 不启动，检查出现 "# == dsh-hello-plugin" 层
dsh --profile demo                               # 启动
dsh plugin --profile demo remove dsh-hello-plugin  # 同时移除依赖和层
```

- 首次使用会初始化 profile（第一个 bundle 是 `@deepseek-ai/dsh-base`），pnpm 链接 checkout（依赖写成 `"link:/path/to/hello-plugin"`），因为包声明了 `dsh.bundle`，dsh 把它追加到 `dsh.profile.bundles`。
- `--profile` **必须在转发给 pnpm 的参数之前**；pnpm 命令之后的一切（含 `-h`/`--help`/`--profile`）原样交给 pnpm。`dsh plugin --profile x --help` 打印 dsh plugin 自己的帮助。
- profile **禁用自动安装 peer**：需要的 peer 包要和插件一起显式 `add`（例如 `dsh plugin --profile web add @deepseek-ai/dsh-hooks-claude-code @deepseek-ai/dsh-hook-protocol`）。
- **安装 ≠ 挂载**：装了插件包不等于 mount 它；bundle 被选中后，它贡献的行才可被配置/覆盖。
- 在跑 HMR 的 profile（内置 profile 都是）里，对已安装的包再次 install（同名、同目录、同 git/tarball spec）会以 `already-installed` 失败且不改 profile 文件；升级/换位置要先 remove 再 install（API：`removeBundle(name)` → `installBundle(spec)`；agent 工具：`remove_bundle` → `install_bundle`）。无 HMR 时仍走 pnpm 并报 `restart-required`。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)、[cli-help.md](../../DSH/docs/cli-help.md)、[upgrade-guide/v0.2.1-alpha.1/plugin-option-placement](../../DSH/docs/upgrade-guide/v0.2.1-alpha.1/plugin-option-placement/guide.md)、[upgrade-guide/v0.2.1-alpha.1/experimental-package-composition](../../DSH/docs/upgrade-guide/v0.2.1-alpha.1/experimental-package-composition/guide.md)、[upgrade-guide/v0.2.1-alpha.2/plugin-install-over-installed](../../DSH/docs/upgrade-guide/v0.2.1-alpha.2/plugin-install-over-installed/guide.md)

## 3. 层顺序与覆盖行

有效配置从空根开始，按序叠加：

1. `dsh.profile.bundles` 中每个 bundle 的 patch，按列表顺序——`@deepseek-ai/dsh-base` 在先，之后按安装顺序。
2. profile 自己的 `cordis.patch.yml`。
3. 主目录级 `$DSH_HOME/cordis.patch.yml`（本机偏好，所有 profile 共享）。
4. 每个 `--patch <path>` overlay，按 argv 顺序。

app 参数（launcher flag 之后的参数）**不是**另一个 patch 层。

覆盖语义（bundle 作者必须记住）：

- 后面的层**按行**胜出；patch **整体替换**一行的 `config`，**不做深合并**。
- 你的 patch 可以按 `id` 覆盖更早层的行（像 `dsh-web-app` 覆盖 `dsh-base` 的行），但必须**重述该行需要的每个 key**，而不只是改动的那个。
- 用户可以在 profile 的 `cordis.patch.yml` 中覆盖你的行而不动你的包，所以默认值要选用户大概率保留的，其余交给 schema 默认。
- in-box bundle 名总是从 dsh 安装本身解析，pnpm 只管理 out-of-tree 包；所以你的 bundle 可以依赖 `@deepseek-ai/dsh-base` 存在且为当前版本。
- 覆盖被移除的行不会插入插件：一个只 enable 已不存在行的 patch 无效，需改为完整 `insert`。
- `!!js` 表达式只在插件 `config` 和条目 `disabled` 中求值；其他条目元数据是字面量，条件组合用 overlay 实现（见 postmortem 0002）。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)、[upgrade-guide/v0.2.1-alpha.1/experimental-package-composition](../../DSH/docs/upgrade-guide/v0.2.1-alpha.1/experimental-package-composition/guide.md)、[postmortem/0002](../../DSH/docs/postmortem/0002-js-expression-disabled-filesystem-tools.md)

## 4. `engines.dsh` 兼容性声明

- 用 SemVer 范围声明支持的 DSH 版本：`"engines": { "dsh": ">=0.2.0 <0.3.0" }`。安装和 profile 启动都会拒绝范围不被当前 DSH 满足的 bundle。
- 有 `engines.dsh` 时**它单独决定**，DSH peer 范围不再放宽或收窄它；没有时才回退到检查 `@deepseek-ai/dsh*` peerDependencies 的范围。
- `engines.dsh` 里写 `workspace:` 视为不兼容（`workspace:` 只在 peer 中有效）；`engines` 非对象或 `engines.dsh` 非字符串 → 清单不可读 → 拒绝。
- 拒绝记录（`IncompatiblePlugin`、`PluginCompatibility`）的字段叫 `requirements`（旧名 `peers`），键为 `engines.dsh` 或 peer 包名。
- 插件索引里版本的 `engines.dsh` 应与包自身的 `engines.dsh` 一致；安装时会再查一遍。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)、[upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh](../../DSH/docs/upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh/guide.md)、[plugin-market.md](../../DSH/docs/user/guide/plugin-market.md)

## 5. 依赖放置规则

### out-of-tree 包

- 必须与宿主**共享实例**的 dsh 包（`@deepseek-ai/cordis`、带 service/类身份的 `@deepseek-ai/dsh-*`）同时写进 `peerDependencies` **和** `devDependencies`：运行时 peer 用安装里的那份；dev 那份供类型检查和独立测试。
- 独立版本的第三方依赖和**无状态** dsh 工具库放 `dependencies`。
- 链接的 checkout 保留自己的 `node_modules`。解析规则：普通导入按 Node 祖先顺序查找，并检查每层目录当前的 peer 声明；**更近的物理包先于更高层的 peer 声明胜出**（所以本地 `node_modules` 里装了一份 dev 副本时要注意）。link 目标可以没有 `package.json`，祖先 peer 仍生效。显式 `require.resolve(..., { paths })` 永远走原生解析。这些规则对 npm、Desktop、源码启动一致；不校验 peer 版本范围，也不会使已加载模块失效。
- 链接一个大 checkout 不会对运行中安装自身的包目录施加 peer 拦截；目标在 profile 内（含 pnpm store）的链接属于 profile 自有内容。

### in-tree 包（`pnpm run constraints` / `verify-package-dependencies` 机械强制）

- `@deepseek-ai/cordis` 同时在 peer 与 dev（同一范围）；每个 dsh peer 都镜像到 devDependencies。
- `@deepseek-ai/schemastery` 放 `dependencies`（运行时校验器）。
- 内部依赖语法：`@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 用 `workspace:*`，其他内部包用 `workspace:~`，`workspace:^` 已废弃；同名依赖在所有 workspace 写法一致，不一致是硬失败。非 workspace 成员的同命名空间包用普通版本范围。
- 扫描失败时**改 manifest**，不要改扫描脚本或放宽 `PACKAGE_DEPENDENCY_POLICY`（需要 domain owner 确认）。
- pnpm 使用严格 symlink linker，未声明依赖直接失败；依赖的 build 脚本必须在 `pnpm-workspace.yaml` 显式 allowlist。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)、[adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)、[defensive-patterns/package-surface.md](../../DSH/docs/defensive-patterns/package-surface.md)、[development.md](../../DSH/docs/development.md)

## 6. surface bundle 与自有命令行

定义可运行 app 的 bundle 挂一个普通 provider 插件行：

```yaml
- id: hello-startup
  name: 'dsh-hello-plugin/startup'
```

- 该插件 `inject = ['cmdlineArgs']`，用自己的 commander program 调 `@deepseek-ai/dsh-cmdline` 的 `parseCmdline`，并在 program 的 action 中提供一个 app 自有 service。
- launcher 把 launcher flag 之后的**同一份不可变参数**交给每个插件；app 专属 flag 无需改 launcher，多个插件可解析同一快照。Loader 行不需要特殊标记或 kind。
- 依赖这些参数的行 `inject` 该 service，并在自己的 `!!js` config 中读取，部署值作为回退：

```yaml
- id: my-app
  name: '@example/my-app'
  inject: [myAppStartup]
  config:
    port: !!js ctx.myAppStartup.port ?? 8080
```

- `--help` 时 provider 不发布 service，因此这些行不会激活。Loader 先等每行的 inject 就绪，再对该行求值 `!!js` config。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)

## 7. 分发方式

### 从 git 安装（含 `prepare` 与 `allowBuilds`）

```sh
dsh plugin --profile demo add github:you/hello-plugin#<sha>
```

- git 安装拿到的是**源码不是构建产物**；没人跑你的 `build`，TS 包会缺 `lib/` 而加载失败。
- **作者**提供 `prepare` 脚本（pnpm 在 git 安装后运行）从源码构建发布入口，且必须**自包含**——不能假设兄弟 monorepo checkout 等开发期上下文。可用专门的 tsdown 配置转译 `src/`，不做 project references/类型检查。
- **用户**需 allowlist：pnpm ≥10 默认拒绝运行 git 依赖的 `prepare`，首次 `add` 失败，dsh 会提示；把 pnpm 打印的精确包键写入 profile 的 `pnpm-workspace.yaml`，再重跑 `add`：

```yaml
allowBuilds:
  dsh-hello-plugin: true
```

- 这等于**授权该包在安装时于本机执行代码**，在 agent 的任何沙箱之外。只允许可信源码，并 pin commit（`#<sha>`）。

### 不需要构建授权的方式

- **发布到 npm**：`pnpm publish` 时已构建好 `lib/`；用户 `dsh plugin add your-package` 安装预构建代码。
- **tarball**：`pnpm pack` 产出，用户 `dsh plugin add ./hello-plugin-0.1.0.tgz`。

来源：[publish.md](../../DSH/docs/user/develop/basic/publish.md)

## 8. 插件索引（plugin index）格式

开启实验性 **Custom plugin indexes** bundle 后，Plugins 页出现 **Discover** 标签，Creator 模式获得只读 `plugin_market` 工具。DSH 不内置索引源；源按 profile 存储，URL 须 `http:`/`https:`、不含用户名/密码/`#` 片段，跨不可信网络应使用 `https:`。安装必须经用户确认，走普通安装流程（含兼容性和 registry 检查）。

索引文件：UTF-8 JSON，默认 ≤128 MiB，2xx 且无重定向，任意静态托管。任一规则违反则**整个索引被拒**，错误带 JSON 路径。未知字段在各层被忽略。

| 层级 | 字段（必填加粗） |
|---|---|
| 根 | **`format`**: `1`；**`title`**（LocalizedText）、`description`；`metadata.categories` / `metadata.labels`（id → `{title}`）；`metadata.sortKeys`（id → `{title, order: "asc"\|"desc"}`）；**`plugins`**（数组顺序即默认展示顺序） |
| 插件 | **`name`**（npm 包名，索引内唯一）；`title`、`description`；`icon`（inline `data:` URL，SVG/PNG/JPEG/WebP ≤32 KiB，或 URL）；`author`；`homepage`（绝对 http(s)）；`repository: {url, directory?}`；`metadata.category`、`metadata.labels`、`metadata.sortKeys`（有限数或 `null`）；**`versions`**（≥1） |
| 版本 | **`version`**（精确 SemVer，插件内唯一）；**`publishTimestamp`**（Unix 秒）；**`source`**：`{type:"npm", registry?}` 或 `{type:"git", url: https, commit: 40 位 hex, path?}`；`engines.dsh`（缺省=任意） |

- `LocalizedText`：字符串或以小写语言 id 为键的对象，对象必须含 `en`。
- 相对 `icon` 相对于索引 URL 解析（把 `index.json` 与 `icons/` 并排发布即可）；跨源绝对 icon URL 必须 `https:`。
- 推荐 sortKey：`github_stars`、`npm_weekly_downloads`（npm `last-week` 窗口，非负整数），需在根 `metadata.sortKeys` 声明。缺失值两个方向都排最后，0 是真实值。
- 推荐版本：兼容当前 DSH 的最高非预发布版本；全是预发布时取最高兼容预发布。
- 安装 spec：npm → `name@version`（有 `registry` 先问它）；git → `git+<url>.git#<commit>`，子目录加 `&path:/<path>`。
- 参考生成器（在 DSH checkout 中）：`pnpm --filter @deepseek-ai/dsh-plugin-market-generator start --input plugins.txt --output site/index.json --title "Team plugins"`。输入每行一个 npm 包名或 https git URL。npm：列出未废弃、非 private、声明 `dsh.bundle` 的版本；git：默认分支上非 private 的 bundle 包，取 `vX.Y.Z`、`X.Y.Z`、`<name>@X.Y.Z` 标签及默认分支版本。只下载读取、不执行代码；缓存在 `.plugin-market-cache`；`GITHUB_TOKEN` 用于 stars。
- 校验库：`packages/util/plugin-market-index` 可在发布前检查索引。

来源：[plugin-market.md](../../DSH/docs/user/guide/plugin-market.md)

## 9. 插件展示元数据（两种模式通用）

- `locale/en.json`（发现入口）及其他语言文件放 `meta.title`、`meta.description`，bundle 还可有 `meta.detail`（包内子目录下的 `.md`/`.markdown` 相对路径，如 `docs/DETAIL.md`；不可放包根；其顶层目录列入 `files`）。
- `package.json` 增加 `exports`：`"./package.json": "./package.json"`、`"./locale/*.json": "./locale/*.json"`，`files` 加 `locale/*.json`。
- 英文标题/描述用 sentence case；描述说明用户可见行为并以句末标点结束。first-party 包/模板须提供 `ja/es/fr/de/ru/pt`（in-tree 用 `pnpm run check:i18n` 检查）。
- 回退：标题 locale `meta.title` → 包根插件的 `package.json.name` → Cordis 插件全名；描述 locale → `package.json.description` → 无。
- 图标：包根插件在导出的 manifest 设顶层 `"icon": "./icon.svg"` 或导出 `./icon`；子路径插件导出 `./<sub>/icon`，文字用 `./<sub>/locale/*.json`（子路径插件从不读 `package.json`）。SVG/PNG/JPEG/WebP ≤256 KiB，自包含，不得越出包目录。读取元数据不激活插件。
- Install 视图仍用 `pnpm view` 的 npm registry 信息，而非 locale 元数据。

来源：[adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)、[upgrade-guide/v0.2.0-rc.2/subpath-plugin-display-manifest](../../DSH/docs/upgrade-guide/v0.2.0-rc.2/subpath-plugin-display-manifest/guide.md)

## 10. in-tree 包清单（`packages/<group>/<pkg>/`）

1. **创建**：`package.json`（从 `packages/core/tools` 复制改）、`tsconfig.json`（extends `../../../tsconfig.base.json`，`rootDir src`，`outDir lib/types`，references `../../../vendor/cosmokit`、`../../../vendor/cordis`，用 Config 时加 `../../../vendor/schemastery`，每个 dsh 依赖加 `../../<group>/<dep>`）、`src/index.ts`、可选 `locale/*.json`、`README.md`。组优先选已有（`core`、`llm`、`shell`、`client`/`host`、`util`、`test-support`…）；新组只是容器，包恰好在其下一层。
2. **package.json 不变量**（`pnpm run constraints` 强制）：`private: true`；`version` 等于根版本；`type: module`；`main: "lib/index.js"`；`types: "lib/types/index.d.ts"`；`exports["."]` 的 `types`/`default` 对应同上；`files` 恰为 `lib/index.js`、`lib/types/**/*.d.ts`、`lib/types/**/*.d.ts.map`、`src` 及网关认可的运行时产物（CLI 包 `lib/bin.js` 紧随 `lib/index.js`）。
3. 包内相对导入在源码里写显式 `.ts` 后缀（编译器改写为 `.js`）。
4. **注册**：Host 包加到 `tsconfig.host.json` references，Client 包加到 `tsconfig.client.json`——普通包**只属于一个** aggregate。新组需在 `tsconfig.base.json` 的 `@deepseek-ai/dsh-*` 通配加 `./packages/<group>/*/src`。workspaces、publint、tsdown、oxlint、constraints 由 glob 自动覆盖。
5. **client 包**：extends `tsconfig.base.client.json`，`package.json` 声明 `dsh.client`，导出 `./client`，使用共享 tsdown 预设 `packages/client/tsdown.client.ts`（细则见 `packages/client/AGENTS.md`）。
6. **拓扑与命名**：可替换能力拆成 Service Definition / Provider / Consumer 包（shell 三件套为模板），单用途插件保持一个包。按稳定职责命名（Controller/Store/Registry/Runtime/Resolver/Provider/Backend/Handle…各有严格定义）；单一引擎类 ctx 键用单数，注册表类用复数；不要在 host/client 两侧复用同一 `Context` 键承载不兼容声明。
7. **exports 只用标准键**：`.`、`./package.json`、`./src/*`、`./client`、`./types`、`./typert`、`./remote`、`./locale/*.json`、`./cordis.patch.yml`。不要为本包私自开新键。
8. **README**：先写包自身的 service API、config、事件、扩展点、设计说明；frontmatter `kind`（group/reference/library/bundle）；结尾依次 `## Model Experience`（每个上下文条目一个 H3，下设 `What the model sees` / `Token effect` / `KV Cache effect` 三个 H4）与 `## Known Limitations and Deferred Work`。无上下文影响的包用审计过的 `None, as …` / `Indirectly, through …` 句式。
9. **验证**：

```sh
pnpm install
pnpm run doc-sync
pnpm run constraints && pnpm run typecheck && pnpm run lint
pnpm run build && pnpm run hygiene
pnpm run verify-package-meta   # 有展示元数据时
```

来源：[adding-a-package.md](../../DSH/docs/cookbook/adding-a-package.md)、[development.md](../../DSH/docs/development.md)、[defensive-patterns/package-surface.md](../../DSH/docs/defensive-patterns/package-surface.md)
