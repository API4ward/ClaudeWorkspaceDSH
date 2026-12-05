# 多机合一 开发记录

按日期追加：决定、踩坑、待办、试跑结果。通用的经验整理进 `docs/plugin-rules.md`。

## 2026-12-05

- `dshw new` 生成骨架（按 DSH 0.2.1-rc.5，包：host tool client bundle）。
- 设置：沿用 owner 在 gold 分支确认过的工作间设置（DSH 0.2.1-rc.5、@api4ward、MIT），`workspace.env` 写 `CONFIGURED=yes`。
- G1/G2：第一版设计是 B 开监听 + SSH 隧道；owner 改为**中继**（可由某台 DSH 运行，也可独立部署公网）、**只给文件传输工具、不给运行命令的工具、执行交给 B 的 agent**、MVP 只做完整 owner 权限。设计见 DESIGN.md。
- 原型先验证了最险的一点：B 的整套 web 界面经两跳反向代理挂在 `/aio/m/<id>/` 下能完整工作（前端资源相对路径，API 按 `document.baseURI` 解析；B 进程内用 `ctx.connection.authenticatedUrl()` 换 cookie）。
- 踩坑：
  - `dshw` 只认 host/tool/client/bundle 四种包，独立中继是第五个包。不改工作间工具：中继作为 `aio` 的 devDependency 由 tsdown 内联进 Host 包；独立中继 tarball 由 `scripts/pack-relay.sh` 打（`dshw pack` 会清空 dist，之后要重跑它）。`dshw check` 的 vitest 路径前缀 `packages/experimental/aio` 恰好也覆盖 `aio-relay`。
  - schemastery 里没有默认值的嵌套对象（`tls: z.object({...})`）被当成必填，加载失败；改成两个有默认值的字符串字段 `tlsCertFile`/`tlsKeyFile`。
  - 0.2.1 的会话日志是 `session.v4.jsonl.zstd`（zstd 压缩），直接 grep 查不到泄漏；试跑脚本用 `zlib.zstdDecompressSync` 解开再查。
  - 重新添加已有机器时，旧实现先覆盖了好的 token 再握手，伪造的配对码会把已有连接弄坏；改为握手成功前什么都不写。
  - B 吊销后 A 只会超时：加了未认证的 `RESET` 帧（“我没有这个通道”），A 收到后重新握手一次；重新握手因配对已不存在而 MAC 失败 → `unauthorized`。中继能伪造 RESET，后果只是多握手一次。
  - 握手限速只对“未知配对 id”计数：错误 token 的一方在 HS2 就失败、不会发 HS3，B 无从得知；token 是 256 位随机数，离线猜不了。
  - `cd X && nohup cmd &` 会把整个 `&&` 列表放进后台子 shell，pid 记的是子 shell、并占住管道；改成 `cd X || exit; nohup cmd &`。
- 试跑（`scripts/instances.sh start embedded|standalone` + `scripts/trial.mjs`，A=:3111、B=:3112、中继 :7411，各自 `DSH_HOME` 在 `.dshw/run/aio-trial/<mode>/homes/`）：两种模式 14 项检查全部通过，截图 `assets/screenshots/e*.png`（B 的插件运行中继）、`s*.png`（独立中继进程，从 tarball `npm install` 后运行）。
