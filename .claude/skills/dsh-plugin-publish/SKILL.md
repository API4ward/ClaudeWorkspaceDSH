---
name: dsh-plugin-publish
description: Use when the working DSH plugin is ready to distribute — tarball, npm under the owner's scope, a listing on dsh-market (the awesome-dsh-plugin registry), or a pull request upstream. Covers version, engines.dsh, pre-release checks, the release repository and the outward-facing steps that need the user's go-ahead.
---

# 分发

发布、推送、开 PR、建仓库、发 Release 都是对外操作：每一步执行前要有用户的明确同意（同意只对那一步有效）。依据 `docs/dsh/packaging-and-distribution.md`。

## 发布前

1. `bin/dshw doctor` 无 ✗；`bin/dshw check --full` 通过；`/dshw-build run` 试跑通过且 NOTES.md 有记录。
2. 版本：`bin/dshw set <name> VERSION x.y.z`（semver）；`engines.dsh`（`DSH_RANGE`）只覆盖测过的 DSH 版本。
3. 包所有者信息已确认（`bin/dshw config`：PKG_SCOPE、PKG_AUTHOR、PKG_REPO、PKG_LICENSE）。
4. 打包时每个包的 README 标题下会自动插入 “Made with DSHW” 徽章（`workspace.env` 的 `DSHW_CREDIT_URL`，设为空可关闭）。只改发出去的副本，`./DSH` 里的 README 不动。

## 渠道（先问用户选哪个）

- **tarball**：`/dshw-build` 产出的 `plugins/<w>/dist/dsh-<版本>/`。`--local` 包只能在本机装；给别人要 npm 发布，或不带 `--local` 重新打包（`bin/dshw pack`）后连同全部 tarball 交付。
- **npm**：要有 `PKG_SCOPE` 的 npm 组织。`bin/dshw pack`（不带 `--local`）后逐个 `npm publish <tgz> --access public`：先发被依赖的包，最后发 bundle。登录和 2FA 由用户完成。
- **dsh-market**：见下一节。前提是 npm 已发布（bundle 的依赖从 npm 解析）。
- **上游 PR**：插件源码本来就是 DSH 仓库约定。需要用户指定 fork 和分支；在一个干净的 DSH checkout（不是 `./DSH`）里放入 `plugins/<w>/packages/*` 并完成 `bin/dshw-sync.py` 做的登记，遵守 DSH 的 `.agents/skills/dsh-pre-push-checks` 和 `dsh-pr-description`。

## 上架 dsh-market

dsh-market（以及 dshmarket.com 等商店）读的是 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 列表：一个插件一个 `data/plugins/*.yml`，由 PR 提交。规则以它的 `contributing.md` 为准，提交前重读一遍。要点：仓库的 `package.json`（根或 `packages/` 子包）声明 `dsh.bundle`；仓库建满 1 天；有 `dsh-plugin` topic；描述单行、句号结尾、只说功能、与代码相符（会被逐句核对）；一个 PR 最多 3 条；`tarball` 必须是 GitHub Release 附件。

插件源码在本工作间里是 DSH 仓库写法，不能直接从源码安装，所以要一个**发布仓库**放打包后的包：

1. **定发布仓库和元数据**（问用户）：`bin/dshw set <name> DIST_REPO https://github.com/<owner>/<repo>`；`DESC_EN`（市场描述，单行句号结尾）、`DESC_ZH`（可选）、`CATEGORY`（`dev`、`tools`、`ui`… 取值见 contributing.md）。可选素材：`plugins/<w>/assets/screenshots/*.png`（1–8 张，商店详情页）和 `plugins/<w>/assets/icon-180.png`（方形位图，商店卡片）。
2. **打包**：`bin/dshw pack`（不带 `--local`）。有 `DIST_REPO` 时，包的 `repository` 指向发布仓库的 `packages/<dir>`——市场靠它把 npm 包和仓库关联起来。
3. **发 npm**（⏸ 用户同意）：按上面 npm 渠道逐个发布。之后核对 `https://registry.npmjs.org/<包名>` 的 `dist-tags.latest` 等于本版本、`dist.tarball` 能下载；国内镜像若还是 `-stage` 占位，`curl -X PUT https://registry.npmmirror.com/<包名>/sync` 后等几分钟。
4. **导出发布仓库**：`bin/dshw export <name>`，默认导出到仓库内的 `.dshw/release/<repo>`（gitignore）；要导出到仓库外的目录（`--to <目录>`）先问用户。生成 `packages/<dir>/`（与 npm 包内容相同）、带徽章和安装说明的 `README.md`、`LICENSE`、bundle 的 `screenshots.json`。把生成的内容给用户看。
5. **建仓库并推送**（⏸ 用户同意）：`gh repo create <owner>/<repo> --public --source <目录> --push`，加 topic：`gh repo edit <owner>/<repo> --add-topic dsh-plugin --add-topic deepseek-harness`。
6. **发 Release**（⏸ 用户同意）：`gh release create v<版本> <dist>/<scope>-dsh-<bundle>-<版本>.tgz --repo <owner>/<repo> --title v<版本> --notes "…"`。
7. **在干净 profile 里验证安装**：`bin/dshw run` 用的是本机 tarball，这里要验证用户的装法——`DSH_HOME=$(mktemp -d .dshw/tmp/verify-XXXX) node_modules/.bin/dsh plugin --profile web add <scope>/dsh-<bundle>`，确认装上后再继续。
8. **生成条目**：等仓库满 1 天后 `bin/dshw market <name>` → `plugins/<w>/market/<owner>__<repo>--packages-<bundle>.yml`（生成物，gitignore，不提交本仓库；要改就改 plugin.env 后重新生成）。核对描述属实、分类合适。
9. **提交 PR**（⏸ 用户同意）：fork awesome-dsh-plugin（本地 clone 放 `.dshw/release/awesome-dsh-plugin`），只加这一个文件（不要改 README，它们是生成的）；本地可在 fork 里 `npm ci && node scripts/generate-readme.mjs` 自查。PR 标题如 `Add <owner>/<repo>#<bundle>`，正文一两句说明插件做什么。被打 `held: author` 时按评论改，推到同一分支并留一条评论。

完成后 `bin/dshw set <name> STATUS released`（PR 为 `review`），NOTES.md 记版本、渠道、npm 包、发布仓库、Release 和市场 PR 链接。
