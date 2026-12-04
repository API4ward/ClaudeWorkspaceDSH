// Regenerate the annotated screenshots of docs/cheatsheet.md.
//
// Needs the calc plugin running against DSH's scripted mock model, so the session shows a real
// tool call and an @calc mention without a provider key:
//
//   (cd DSH && pnpm run mock:llm --port 8123 --sequence tool_call_success,success --repeat-last \
//      --tool-name calc_set_expression --tool-arguments '{"expression":"(2+3)*7"}' \
//      --success-text '已把算式改成 (2+3)×7，计算器页面现在显示 = 35。')
//   DEEPSEEK_BASE_URL=http://127.0.0.1:8123/v1 DEEPSEEK_API_KEY=mock-key bin/dshw run calc
//   node docs/cheatsheet/capture.mjs "<url printed by dshw run>"
//
// Uses the Playwright copy inside ./DSH and the system Chrome. Box colours say which kind of
// package provides the element: client blue, host orange, tool green, bundle purple, DSH grey.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readdirSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const ws = join(here, '..', '..')
const pnpmDir = join(ws, 'DSH', 'node_modules', '.pnpm')
const pw = readdirSync(pnpmDir).filter((d) => /^playwright@\d/.test(d)).sort().at(-1)
if (!pw) throw new Error('playwright not found in DSH/node_modules; run bin/dshw dsh fetch')
const { chromium } = createRequire(join(pnpmDir, pw, 'node_modules', 'playwright', 'package.json'))('playwright')

const url = process.argv[2]
if (!url) throw new Error('usage: node docs/cheatsheet/capture.mjs <dsh url with token>')

const C = { client: '#1C7ED6', host: '#E8590C', tool: '#2F9E44', bundle: '#7048E8', dsh: '#495057' }

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-US' })

/** Union of the bounding boxes of the given locators, padded. */
async function rect(pad, ...locators) {
  const boxes = []
  for (const l of locators) {
    const b = await l.first().boundingBox()
    if (!b) throw new Error(`no box for ${l}`)
    boxes.push(b)
  }
  const x = Math.min(...boxes.map((b) => b.x)) - pad
  const y = Math.min(...boxes.map((b) => b.y)) - pad
  const r = Math.max(...boxes.map((b) => b.x + b.width)) + pad
  const btm = Math.max(...boxes.map((b) => b.y + b.height)) + pad
  return { x, y, w: r - x, h: btm - y }
}

/** Draw numbered boxes over the page and screenshot it. */
async function shoot(name, notes, clip) {
  await page.evaluate((notes) => {
    document.getElementById('cheat-overlay')?.remove()
    const root = document.createElement('div')
    root.id = 'cheat-overlay'
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font:600 13px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'
    for (const n of notes) {
      const box = document.createElement('div')
      box.style.cssText = `position:absolute;left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;border:2.5px ${n.dashed ? 'dashed' : 'solid'} ${n.color};border-radius:8px;box-sizing:border-box;background:${n.color}0d`
      const tag = document.createElement('div')
      tag.textContent = `${n.n}  ${n.label}`
      const below = n.y < 24 || n.tagBelow
      const place = n.tagTop ? 'right:8px;top:8px' : n.tagInside ? 'right:6px;top:50%;transform:translateY(-50%)'
        : n.tagLeft ? 'right:calc(100% + 6px);top:50%;transform:translateY(-50%)'
        : `${n.tagRight ? 'right:-2px' : 'left:-2px'};${below ? 'bottom:-24px' : 'top:-24px'}`
      tag.style.cssText = `position:absolute;${place};white-space:nowrap;background:${n.color};color:#fff;padding:2px 8px;border-radius:6px;line-height:18px;box-shadow:0 1px 3px #0003`
      box.append(tag)
      root.append(box)
    }
    document.body.append(root)
  }, notes)
  await page.screenshot({ path: join(here, `${name}.png`), ...(clip ? { clip } : {}) })
  await page.evaluate(() => document.getElementById('cheat-overlay')?.remove())
  console.log(`wrote docs/cheatsheet/${name}.png`)
}

const note = (n, label, color, r, extra = {}) => ({ n, label, color, ...r, ...extra })
const byLabel = (l) => page.getByLabel(l, { exact: true })
const button = (name) => page.getByRole('button', { name, exact: true })
const composer = () => page.getByLabel('Message or run a task, / commands, @ files or sessions')

await page.goto(url)
await page.waitForTimeout(3000)

// ── 1. Session ──────────────────────────────────────────────────────────────
await page.setViewportSize({ width: 1440, height: 760 })
let session = page.getByRole('treeitem').filter({ hasText: '已把算式改成' })
if (await session.count() === 0) {
  await composer().click()
  await page.keyboard.type('@calc')
  await page.waitForTimeout(800)
  await page.getByText('Calculator', { exact: true }).last().click()
  await page.keyboard.type('把算式改成 (2+3)*7')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(5000)
  session = page.getByRole('treeitem').filter({ hasText: '已把算式改成' })
}
await session.first().click()
await page.waitForTimeout(1500)
const toolRow = page.getByText('Tool call', { exact: true })
if (!await page.getByText('Called tools').first().isVisible()) await page.getByText('Completed in', { exact: false }).first().click()
await page.waitForTimeout(400)
if (!await toolRow.first().isVisible()) await page.getByText('Called tools').first().click()
await page.waitForTimeout(400)

const userMsg = page.getByText('把算式改成 (2+3)*7', { exact: false }).last()
const reply = page.locator('p, div').filter({ hasText: /^已把算式改成 \(2\+3\)×7，计算器页面现在显示 = 35。$/ }).last()
await shoot('1-session', [
  note(1, '全局面板列表', C.dsh, await rect(4, byLabel('Global panels')), { dashed: true, tagRight: true }),
  note(2, '插件入口（client）', C.client, await rect(1, button('Calculator')), { tagInside: true }),
  note(3, '工作区与会话列表', C.dsh, await rect(4, page.getByRole('treeitem').first(), session.first()), { dashed: true, tagBelow: true }),
  note(4, '会话：标题 · Chat / Trajectory', C.dsh, await rect(4, page.locator('header').first()), { dashed: true, tagBelow: true }),
  note(5, '用户消息 · @calc 上下文（host 注入）', C.host, await rect(6, button('calc'), userMsg), { tagRight: true }),
  note(6, '一个回合（turn）的多个 step', C.dsh, await rect(4, page.getByText('Completed in', { exact: false }).first()), { dashed: true, tagRight: true }),
  note(7, '工具调用（tool）', C.tool, await rect(4, page.getByRole('button').filter({ hasText: 'calc_set_expression' }).first()), { tagInside: true }),
  note(8, '模型回复', C.dsh, await rect(4, reply), { dashed: true, tagInside: true }),
  note(9, '输入框：@ 引用 · / 命令', C.dsh, await rect(4, composer(), byLabel('Add files or run commands')), { dashed: true }),
  note(10, '权限模式（审批）', C.dsh, await rect(3, page.getByRole('button', { name: /^Access mode/ })), { dashed: true }),
  note(11, '模型（LLM adapter）', C.dsh, await rect(3, page.getByRole('button', { name: /^Select model/ })), { dashed: true, tagRight: true }),
  note(12, '用量 · KV cache 命中 · 上下文占用', C.dsh, await rect(3, page.getByRole('button', { name: /turns? \d+ steps?/ }), page.getByRole('button', { name: /of context used/ })), { dashed: true, tagLeft: true }),
])

// ── 2. @ mention menu ───────────────────────────────────────────────────────
await composer().click()
await page.keyboard.type('@ca')
await page.waitForTimeout(1000)
const row = page.getByText('Give the agent the calculator expression and result')
await shoot('2-mention', [
  note(1, '@ 菜单项（client 注册的 mention source）', C.client, await rect(4, page.getByText('Calculator', { exact: true }).last(), row)),
  note(2, '选中后插入 @calc；发送时 host 注入算式', C.host, await rect(4, composer()), { tagInside: true }),
], { x: 280, y: 480, width: 1160, height: 280 })
await page.keyboard.press('Escape')
await page.keyboard.press('Meta+A')
await page.keyboard.press('Backspace')

// ── 3. Plugin page ──────────────────────────────────────────────────────────
await page.setViewportSize({ width: 1440, height: 640 })
await button('Calculator').click()
await page.waitForTimeout(1500)
const display = page.locator('output, [aria-live]').filter({ hasText: '35' }).first()
await shoot('3-page', [
  note(1, '侧栏入口（client）', C.client, await rect(1, button('Calculator')), { tagInside: true }),
  note(2, '插件页面（client：main slot）', C.client, await rect(8, page.getByRole('heading', { name: 'Calculator' }), page.getByText('Type @calc in a chat', { exact: false })), { tagInside: true }),
  note(3, '状态来自 host 服务（@Remote 流 watch）', C.host, await rect(4, display), { tagRight: true }),
  note(4, '按键 → @Remote 方法', C.client, await rect(4, button('Clear'), button('Backspace'), button('Divide')), { tagBelow: true }),
  note(5, '历史：host 的存储域（storageDomain）', C.host, await rect(6, page.getByText('History', { exact: true }), page.getByText('Clear history'), page.getByText('= 24', { exact: true })), { tagBelow: true, tagRight: true }),
])

// ── 4. Plugins page ─────────────────────────────────────────────────────────
await page.setViewportSize({ width: 1440, height: 920 })
await button('Plugins').click()
await page.waitForTimeout(2500)
const installed = page.getByText('Installed plugins', { exact: true })
await installed.waitFor()
const calcRow = page.getByText('A calculator page for basic arithmetic', { exact: false })
await shoot('4-plugins', [
  note(1, '安装插件：tarball / npm / git', C.dsh, await rect(4, page.getByRole('button', { name: /Add plugin/ })), { dashed: true, tagBelow: true, tagRight: true }),
  note(2, '内置插件的设置卡（Config）', C.dsh, await rect(6, page.getByText('Built-in plugin settings', { exact: true }), page.getByText('Shell', { exact: true }).locator('../..')), { dashed: true }),
  note(3, '实验插件（experimental 组，默认关）', C.dsh, await rect(6, page.getByText('Experimental plugins', { exact: true }), page.getByText('Developer Tools', { exact: true }).locator('../..'), page.getByRole('switch').nth(3)), { dashed: true }),
  note(4, '已安装的插件 = 一个 bundle；开关 = 加载/卸载它', C.bundle, await rect(6, installed, calcRow, page.getByRole('switch').last())),
])

// ── 5. Plugin detail ────────────────────────────────────────────────────────
await byLabel('View Calculator').click()
await page.waitForTimeout(2000)
const comp = (pkg) => page.getByText(pkg, { exact: true })
await shoot('5-plugin-detail', [
  note(1, 'bundle：名称 · 版本 · 包名 · 描述', C.bundle, await rect(6, page.getByText('v0.1.0', { exact: true }), page.getByText('@api4ward/dsh-calc-bundle', { exact: true }), page.getByText('A calculator page for basic arithmetic', { exact: false })), { tagBelow: true }),
  note(2, '卸载 · bundle 总开关', C.bundle, await rect(4, page.getByRole('button', { name: /Uninstall/ }), page.getByRole('switch').first()), { tagBelow: true, tagRight: true }),
  note(3, 'host 包：服务 · 状态 · @calc 注入', C.host, await rect(6, page.getByText('Keeps the global expression', { exact: false }).locator('..'), comp('@api4ward/dsh-calc'), page.getByRole('switch').nth(1)), { tagTop: true }),
  note(4, 'tool 包：模型工具', C.tool, await rect(6, page.getByText('Lets agents read', { exact: false }).locator('..'), comp('@api4ward/dsh-tool-calc'), page.getByRole('switch').nth(2)), { tagTop: true }),
  note(5, 'client 包：页面 · 侧栏 · @ 菜单', C.client, await rect(6, page.getByText('The calculator page in the sidebar', { exact: false }).locator('..'), comp('@api4ward/dsh-client-calc'), page.getByRole('switch').nth(3)), { tagTop: true }),
], { x: 280, y: 0, width: 1160, height: 630 })

await browser.close()
