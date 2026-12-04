---
name: dshw-build
description: Build the working DSH plugin inside the downloaded DSH source (./DSH) — sync and register its packages, build:artifacts, run its tests and lint, pack installable tarballs — then fix failures in plugins/<working>/ and optionally trial-run it. Use when the user runs /dshw-build or asks to build, test, package or try the working plugin.
argument-hint: "[run] [--no-test] [--no-pack]"
---

# /dshw-build — 构建 working plugin

参数：`$ARGUMENTS`。`run` = 构建后试跑；`--no-test`、`--no-pack` 原样传给 dshw。

## 0. 前提

```sh
bin/dshw current      # 没有 → 提醒用户先 /dshw-create 或 /dshw-resume，停止
bin/dshw dsh status   # ./DSH 版本必须等于 DSH_VERSION，否则 bin/dshw dsh fetch
```

## 1. 构建

```sh
bin/dshw build [--no-test] [--no-pack]
```

（首次或换版本后几分钟，之后约半分钟；超过两分钟时放后台跑。）它依次做：

1. **同步**：`plugins/<w>/packages/<dir>` → `./DSH/packages/<group>/<dir>`，并自动登记 `tsconfig.base.json` paths、`tsconfig.host.json` / `tsconfig.client.json` 引用、experimental 包名例外（`bin/dshw-sync.py`）。
2. **构建**：在 `./DSH` 里 `pnpm install` + `pnpm run build:artifacts`（TypeScript、Typert 生成、tsdown、页面 bundle 全用 DSH 自己的工具链）。
3. **测试与 lint**：`vitest run` 和 `scripts/run-oxlint.ts`，只跑本插件的包。
4. **打包**：`bin/dshw-pack.py` 把构建产物改名为 `$PKG_SCOPE/dsh-<dir>`、`workspace:` 依赖换成 npm 版本、写 `engines.dsh`，`--local` 让 bundle 指向同目录 tarball → `plugins/<w>/dist/dsh-<DSH_VERSION>/*.tgz`。

## 2. 失败时

- 读报错，**只在 `plugins/<w>/` 里修**（`./DSH` 是下载的 DSH 源码，钩子会拦截对它的编辑；同步会覆盖它）。
- 改完重跑 `bin/dshw build`（只想快速看测试：`bin/dshw sync && bin/dshw check`）。
- 是 DSH 版本差异（API、依赖、语言数量）时，对照 `./DSH` 里同类包的写法改插件，结论记 `plugins/<w>/NOTES.md`；通用的坑追加 `docs/plugin-rules.md` §8。
- `bin/dshw doctor` 检查包名、语言文件和登记。

## 3. 试跑（参数含 `run`，或用户要看效果）

```sh
bin/dshw run      # 同版本 npm dsh、隔离 DSH_HOME（.dshw/run/homes/<w>，仓库内），重新安装 bundle tarball，打印带 token 的地址
```

按 `dsh-plugin-trial` 技能在内置浏览器里验收；看完 `bin/dshw stop`。`.dshw/tmp`（构建、测试、试跑共用的 TMPDIR）变大时，在没有构建和试跑运行时 `bin/dshw clean`。

## 4. 报告

几行：构建是否通过、测试数、tarball 路径（bundle 那个可以直接 `dsh plugin --profile <p> add`）、试跑结果、剩余问题。重要结果追加到 `plugins/<w>/NOTES.md`（日期、DSH 版本、做了什么、结果）。
