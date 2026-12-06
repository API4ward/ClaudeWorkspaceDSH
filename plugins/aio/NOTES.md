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

## 2026-12-07

- 两台真机试跑准备：`scripts/pack-trial-kit.sh` 生成 `dist/trial-kit/`（发布形态的 4 个包 + 独立中继、`kit.sh`、`TRIAL.md`、SHA256SUMS）和 `dist/aio-trial-kit-0.1.0.tar.gz`，最后把 `dist/dsh-<ver>/` 恢复成 `--local` 包（instances.sh 要用）。
- 踩坑：
  - `--local` 包的 `file:` 是本机绝对路径；发布形态的 bundle 依赖 `0.1.0` 又不在 npm 上。pnpm 把 tarball 里相对的 `file:` 按 profile 目录解析，目录安装会变成 `link:`。所以 `kit.sh install` 在目标机器上把 bundle 的三个依赖改写成 kit 所在位置的绝对 `file:` 再 `npm pack`，再 `dsh plugin add`。
  - npm 11.20 默认不跑安装脚本（node-pty、koffi、dsh-subprocess-local、protobufjs），所以 DSH 运行时用 pnpm 安装，加 `allowBuilds`（同工作间根的 pnpm-workspace.yaml）。
  - 同一个中继可以用不同的 URL 写法连接（IP、主机名、publicUrl），但一个地址在中继上只能有一条连接。A 自己运行中继时，按 B 配对码里的写法再连一次会被 409 拒绝，A 永远连不上 B。修复：添加机器时如果已经有一条连到同一中继（访问密钥相同）的连接，就沿用那个 URL。用单测覆盖（`localhost` 对 `127.0.0.1`）。没覆盖的情况：先按一种写法添加机器，后来又把“外部中继”设成同一中继的另一种写法。
  - 内置中继的访问密钥以前只在凭据库里，B 要把 A 的中继设成“外部中继”时拿不到。现在页面上有 **显示访问密钥**（Remote `relayServerKey`）。
  - 跨机器用不了的配置：中继监听 127.0.0.1 时（或者外部中继地址写成 127.0.0.1），配对码里带的就是回环地址，别的机器拿到后会去连它自己。只适合单机试跑；TRIAL.md 要求填局域网 IP。B 的 web 界面只绑 127.0.0.1 没问题（转发走通道，不走网络）。
  - 填完“外部中继”后，状态要等下一次刷新（20 秒）才会从“正在连接”变成“已连接”。
