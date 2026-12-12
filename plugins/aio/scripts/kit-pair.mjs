// Check one server/slaver pair set up with the trial kit (dev only, not shipped):
//
//   [AIO_B_NAME=B] node plugins/aio/scripts/kit-pair.mjs <A url with token> <B url with token> <B workspace dir> <A mock-LLM port> [<relay url> <relay key file>]
//
// A is the machine that controls, B the one being controlled. B joins its external relay (the given
// relay url and key; without them, A's built-in relay, with the key read from A's page), issues a
// pairing code, A adds B, opens B's interface inside its page, and A's agent writes a file in B's
// workspace with aio_write_file (A's model is DSH's mock LLM on <A mock-LLM port>, started here).
// Uses the Playwright copy inside ./DSH and the system Chrome, like trial.mjs.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const [aUrl, bUrl, bWorkspace, mockPort, relayUrlArg, relayKeyFile] = process.argv.slice(2)
if (!mockPort) { console.error('usage: kit-pair.mjs <A url> <B url> <B workspace dir> <A mock port> [<relay url> <relay key file>]'); process.exit(2) }
const here = dirname(fileURLToPath(import.meta.url))
const ws = join(here, '..', '..', '..')
const pnpmDir = join(ws, 'DSH', 'node_modules', '.pnpm')
const pw = readdirSync(pnpmDir).filter((d) => /^playwright@\d/.test(d)).sort().at(-1)
const { chromium } = createRequire(join(pnpmDir, pw, 'node_modules', 'playwright', 'package.json'))('playwright')

const bName = process.env.AIO_B_NAME ?? 'B'
let failed = false
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed = true }

const mock = spawn('node', ['--import', 'tsx', 'packages/test-support/llm-mock-server/src/bin.ts', '--port', mockPort,
  '--sequence', 'tool_call_success,success', '--repeat-last', '--tool-name', 'aio_write_file',
  '--tool-arguments', JSON.stringify({ machine: bName, workspace: 'default-workspace', path: 'notes/from-a.md', content: '# Hello from A\n' }),
  '--success-text', '已在机器 B 写好 notes/from-a.md。'], { cwd: join(ws, 'DSH'), stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((resolve) => { mock.stdout.once('data', resolve) })

const browser = await chromium.launch({ channel: 'chrome' })
async function open(url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  await page.goto(url)
  await page.waitForTimeout(3000)
  const notice = page.getByRole('button', { name: '继续' })
  if (await notice.count()) { await notice.first().click(); await page.waitForTimeout(500) }
  return page
}
const aioPage = async (page) => { await page.getByText('多机合一', { exact: true }).first().click(); await page.waitForTimeout(1500) }

try {
  const a = await open(aUrl)
  const b = await open(bUrl)
  await aioPage(a)
  await aioPage(b)
  let relayUrl = relayUrlArg
  let key = relayKeyFile ? readFileSync(relayKeyFile, 'utf8').trim() : ''
  if (!relayUrl) {
    const status = await a.getByText(/内置中继：/).first().innerText()
    relayUrl = status.match(/wss?:\/\/[^\s，,]+/)?.[0]
    check(Boolean(relayUrl), `A runs the built-in relay (${status.trim()})`)
    await a.getByRole('button', { name: '显示访问密钥' }).click()
    await a.getByTestId('aio-relay-key').waitFor()
    key = await a.getByTestId('aio-relay-key').inputValue()
  }
  await b.getByLabel('中继地址（wss://…）').fill(relayUrl)
  await b.getByLabel('中继访问密钥').fill(key)
  await b.getByRole('button', { name: '使用这个中继' }).click()
  await b.waitForTimeout(2500)
  for (let i = 0; i < 30 && !/已连接/.test(await b.getByTestId('aio-home-status').innerText()); i += 1) {
    await b.getByRole('button', { name: '刷新' }).click()
    await b.waitForTimeout(1000)
  }
  check(/已连接/.test(await b.getByTestId('aio-home-status').innerText()), `B is online through ${relayUrl}`)

  await b.getByLabel('对方机器的名字').fill('A')
  await b.getByRole('button', { name: '生成配对码' }).click()
  await b.waitForSelector('[data-testid="aio-pairing-code"]')
  const code = await b.getByTestId('aio-pairing-code').inputValue()
  await b.getByRole('button', { name: '完成' }).click()
  await a.getByLabel('配对码').fill(code)
  await a.getByRole('button', { name: '添加', exact: true }).click()
  const card = a.locator('[data-testid="aio-machine"][data-status="online"]').filter({ hasText: bName })
  await card.first().waitFor({ timeout: 30000 })
  check(true, `A added B: ${(await card.first().innerText()).replace(/\s+/g, ' ').slice(0, 120)}`)

  await card.first().getByRole('button', { name: '在这里打开' }).click()
  const frame = a.frameLocator('[data-testid="aio-frame"]')
  await frame.getByText('新会话', { exact: true }).first().waitFor({ timeout: 30000 })
  check(true, 'A shows B\'s interface (在这里打开)')
  await a.getByRole('button', { name: '返回机器列表' }).click()

  await a.getByText('新会话', { exact: true }).first().click()
  await a.waitForTimeout(1500)
  await a.locator('[contenteditable="true"], textarea').first().click()
  await a.keyboard.type('在机器 B 的默认工作区写 notes/from-a.md')
  await a.keyboard.press('Enter')
  const allow = a.getByRole('button', { name: '允许一次' })
  await allow.waitFor({ timeout: 30000 })
  await allow.click()
  const file = join(bWorkspace, 'notes', 'from-a.md')
  for (let i = 0; i < 20 && !existsSync(file); i += 1) await a.waitForTimeout(500)
  check(existsSync(file) && readFileSync(file, 'utf8').includes('Hello from A'), `aio_write_file wrote ${file}`)

  // Leave the homes clean for the next run: B revokes A, A removes B.
  await aioPage(b)
  await b.getByTestId('aio-peer').first().getByRole('button', { name: '吊销' }).click().catch(() => {})
  await b.getByRole('button', { name: '不再使用外部中继' }).click().catch(() => {})
} catch (error) {
  check(false, String(error?.message ?? error).split('\n')[0])
} finally {
  mock.kill()
  await browser.close()
}
process.exit(failed ? 1 : 0)
