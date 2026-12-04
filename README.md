# ClaudeWorkspaceDSH

开发 DeepSeek Harness（DSH）插件的工作间：插件源码在 `plugins/`，在下载的 DSH 源码（`./DSH`）里构建，打包成可安装的 tarball。附带示例插件 calc（计算器：页面、模型工具、`@calc` 上下文、存储都有）。

上手教程：[docs/tutorial.md](docs/tutorial.md)（从一句话到上架插件市场）。DSH 插件的基本概念见 [docs/cheatsheet.md](docs/cheatsheet.md)（带标注的截图）。

![会话里的插件概念](docs/cheatsheet/1-session.png)

在这个目录里启动 Claude Code，然后：

```
/dshw-help                               使用指南
/dshw-create <plugin> <description>      新插件（第一次会先请你设置 DSH 版本和包所有者）
/dshw-resume <plugin>                    继续开发已有插件
/dshw-build [run]                        构建、测试、打包（run：再试跑）
```

不经 Claude 也能用 CLI：

```sh
bin/dshw init --dsh-version 0.2.1-rc.5 --scope @api4ward   # 设置并下载 ./DSH
bin/dshw use calc && bin/dshw build && bin/dshw run
```

详见 [docs/guide.md](docs/guide.md)；规则与踩坑见 [docs/plugin-rules.md](docs/plugin-rules.md)。

## 许可证

[MIT](LICENSE)。`./DSH` 是下载的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 源码（MIT），不属于本仓库。
