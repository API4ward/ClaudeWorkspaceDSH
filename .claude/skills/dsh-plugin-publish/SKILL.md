---
name: dsh-plugin-publish
description: Use when the working DSH plugin is ready to distribute — tarball, npm under the owner's scope, or a pull request upstream. Covers version, engines.dsh, pre-release checks and the outward-facing steps that need the user's go-ahead.
---

# 分发

发布、推送、开 PR 都是对外操作：每一步执行前要有用户的明确同意（同意只对那一步有效）。依据 `docs/dsh/packaging-and-distribution.md`。

## 发布前

1. `bin/dshw doctor` 无 ✗；`bin/dshw check --full` 通过；`/build run` 试跑通过且 NOTES.md 有记录。
2. 版本：`bin/dshw set <name> VERSION x.y.z`（semver）；`engines.dsh`（`DSH_RANGE`）只覆盖测过的 DSH 版本。
3. 包所有者信息已确认（`bin/dshw config`：PKG_SCOPE、PKG_AUTHOR、PKG_REPO、PKG_LICENSE）。

## 渠道（先问用户选哪个）

- **tarball**：`/build` 产出的 `plugins/<w>/dist/dsh-<版本>/`。`--local` 包只能在本机装；给别人要 npm 发布，或不带 `--local` 重新打包（`bin/dshw pack`）后连同全部 tarball 交付。
- **npm**：要有 `PKG_SCOPE` 的 npm 组织。`bin/dshw pack`（不带 `--local`）后逐个 `npm publish <tgz> --access public`：先发被依赖的包，最后发 bundle。登录和 2FA 由用户完成。
- **上游 PR**：插件源码本来就是 DSH 仓库约定。需要用户指定 fork 和分支；在一个干净的 DSH checkout（不是 `./DSH`）里放入 `plugins/<w>/packages/*` 并完成 `bin/dshw-sync.py` 做的登记，遵守 DSH 的 `.agents/skills/dsh-pre-push-checks` 和 `dsh-pr-description`。

完成后 `bin/dshw set <name> STATUS released`（PR 为 `review`），NOTES.md 记版本和渠道。
