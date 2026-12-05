// Walk the All-in-one acceptance path on two DSH instances and save screenshots (dev only, not shipped).
//
//   bin/dshw build && plugins/aio/scripts/pack-relay.sh
//   plugins/aio/scripts/instances.sh start embedded      # or: standalone
//   node plugins/aio/scripts/trial.mjs                   # reads the mode from .dshw/run/aio-trial/mode
//   plugins/aio/scripts/instances.sh stop
//
// A's model is DSH's mock LLM on :8131, restarted for each step with the tool call that step needs;
// B's model (started by instances.sh) always answers with a fixed text. Uses the Playwright copy
// inside ./DSH and the system Chrome, like docs/cheatsheet/capture.mjs.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const ws = join(here, '..', '..', '..')
const out = join(here, '..', 'assets', 'screenshots')
mkdirSync(out, { recursive: true })
const pnpmDir = join(ws, 'DSH', 'node_modules', '.pnpm')
const pw = readdirSync(pnpmDir).filter((d) => /^playwright@\d/.test(d)).sort().at(-1)
if (!pw) throw new Error('playwright not found in DSH/node_modules; run bin/dshw dsh fetch')
const { chromium } = createRequire(join(pnpmDir, pw, 'node_modules', 'playwright', 'package.json'))('playwright')

const root = join(ws, '.dshw', 'run', 'aio-trial')
const mode = readFileSync(join(root, 'mode'), 'utf8').trim()
const run = join(root, mode)
const aUrl = readFileSync(join(run, 'a.url'), 'utf8').trim()
const bUrl = readFileSync(join(run, 'b.url'), 'utf8').trim()
const prefix = mode === 'standalone' ? 's' : 'e'
const RELAY_URL = 'ws://127.0.0.1:7411/aio-relay/v1'

/** Text of a file, decompressing zstd session logs. */
const textOf = (path) => (path.endsWith('.zstd') ? zstdDecompressSync(readFileSync(path)) : readFileSync(path)).toString('utf8')
/** Every file under a directory, skipping installed packages. */
function filesUnder(dir) {
  const found = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) { if (name !== 'node_modules' && name !== 'relay') found.push(...filesUnder(path)); continue }
    found.push(path)
  }
  return found
}
/** Whether any session log of a home contains a text. */
const sessionsMention = (home, needle) => filesUnder(join(run, 'homes', home, 'sessions')).some(f => textOf(f).includes(needle))

const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} [${mode}] ${what}`); if (!ok) process.exitCode = 1 }

// --- A's scripted model -------------------------------------------------------------------------
let mock
async function scriptA(tool, args, text) {
  if (mock !== undefined) {
    mock.kill()
    await new Promise((resolve) => { mock.once('exit', resolve) })
  }
  mock = spawn('node', ['--import', 'tsx', 'packages/test-support/llm-mock-server/src/bin.ts', '--port', '8131',
    '--sequence', 'tool_call_success,success', '--repeat-last', '--tool-name', tool, '--tool-arguments', JSON.stringify(args),
    '--success-text', text], { cwd: join(ws, 'DSH'), stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve) => { mock.stdout.once('data', resolve) })
}

// --- Browser --------------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
async function open(url, name) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`) })
  await page.goto(url)
  await page.waitForTimeout(3000)
  const notice = page.getByRole('button', { name: '继续' })
  if (await notice.count()) { await notice.first().click(); await page.waitForTimeout(500) }
  return page
}
const shot = async (page, name) => { await page.screenshot({ path: join(out, `${prefix}${name}`) }); console.log('saved', `${prefix}${name}`) }
const aioPage = async (page) => { await page.getByText('多机合一', { exact: true }).first().click(); await page.waitForTimeout(1500) }

const b = await open(bUrl, 'B')
const a = await open(aUrl, 'A')

// 1. B: become reachable (standalone: through the external relay) and issue a pairing code for A.
await aioPage(b)
if (mode === 'standalone') {
  const key = readFileSync(join(run, 'relay.key'), 'utf8').trim()
  await b.getByLabel('中继地址（wss://…）').fill(RELAY_URL)
  await b.getByLabel('中继访问密钥').fill(key)
  await b.getByRole('button', { name: '使用这个中继' }).click()
  await b.waitForTimeout(2500)
}
for (let i = 0; i < 20 && !/已连接/.test(await b.getByTestId('aio-home-status').innerText()); i += 1) {
  await b.getByRole('button', { name: '刷新' }).click()
  await b.waitForTimeout(500)
}
check(/已连接/.test(await b.getByTestId('aio-home-status').innerText()), 'B is online on its relay')
await b.getByLabel('对方机器的名字').fill('A')
await b.getByRole('button', { name: '生成配对码' }).click()
await b.waitForSelector('[data-testid="aio-pairing-code"]')
const code = await b.getByTestId('aio-pairing-code').inputValue()
check(code.startsWith('aio1.'), 'B issued a pairing code')
// Do not put a usable code into a screenshot.
await b.addStyleTag({ content: '[data-testid="aio-pairing-code"]{-webkit-text-security:disc;color:transparent;text-shadow:0 0 6px #888}' })
await b.getByTestId('aio-pairing-code').scrollIntoViewIfNeeded()
await shot(b, '1-b-pairing.png')
await b.getByRole('button', { name: '完成' }).click()

// 2. A: add B with the code; B and its workspaces appear.
await aioPage(a)
await a.getByLabel('配对码').fill(code)
await a.getByRole('button', { name: '添加', exact: true }).click()
await a.waitForSelector('[data-testid="aio-machine"][data-status="online"]', { timeout: 20000 })
check((await a.getByTestId('aio-machine').first().innerText()).includes('default-workspace'), 'A lists B\'s workspace')
await shot(a, '2-a-machines.png')

// A wrong code is refused.
const forged = `aio1.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(code.slice(5), 'base64url').toString()), t: `aio_${'x'.repeat(43)}` })).toString('base64url')}`
await a.getByLabel('配对码').fill(forged)
await a.getByRole('button', { name: '添加', exact: true }).click()
await a.waitForTimeout(4000)
check(/拒绝|refused/.test(await a.getByRole('alert').first().innerText().catch(() => '')), 'a forged token is refused')
await a.getByLabel('配对码').fill('')

// 3. A opens B's web interface inside its own page and runs a session on B.
await a.getByRole('button', { name: '在这里打开' }).first().click()
const frame = a.frameLocator('[data-testid="aio-frame"]')
await frame.getByText('新会话', { exact: true }).first().waitFor({ timeout: 20000 })
const innerNotice = frame.getByRole('button', { name: '继续' })
if (await innerNotice.count()) { await innerNotice.first().click(); await a.waitForTimeout(500) }
await frame.getByText('新会话', { exact: true }).first().click()
await a.waitForTimeout(1500)
await frame.locator('[contenteditable="true"], textarea').first().click()
await a.keyboard.type('你好，B！这条消息是在机器 A 上输入的。')
await a.keyboard.press('Enter')
await frame.getByText('B 的 agent：已在机器 B 上完成任务').first().waitFor({ timeout: 20000 })
check(true, 'a session on B answered inside A')
await a.waitForTimeout(800)
await shot(a, '3-a-operates-b.png')
await a.getByRole('button', { name: '返回机器列表' }).click()

// 4. A's agent works in B's workspace with the file tools.
async function ask(prompt) {
  await a.getByText('新会话', { exact: true }).first().click()
  await a.waitForTimeout(1500)
  await a.locator('[contenteditable="true"], textarea').first().click()
  await a.keyboard.type(prompt)
  await a.keyboard.press('Enter')
  await a.waitForTimeout(4000)
}
async function approve() {
  const allow = a.getByRole('button', { name: '允许一次' })
  await allow.waitFor({ timeout: 15000 })
  return allow
}
const bWorkspace = join(run, 'homes', 'b', 'documents', 'deepseek-harness', 'default-workspace')

await scriptA('aio_write_file', { machine: 'B', workspace: 'default-workspace', path: 'notes/from-a.md', content: '# Hello from A\n\nWritten by the agent on machine A through All-in-one.\n' },
  '已在机器 B 的 default-workspace 写好 notes/from-a.md。')
await ask('在机器 B 的默认工作区写一条问候：notes/from-a.md')
const allow = await approve()
check((await a.getByText('写入机器 B 的工作区 default-workspace里的 notes/from-a.md').count()) > 0, 'approval card names the file and machine')
await shot(a, '4-a-approval.png')
await allow.click()
await a.waitForTimeout(4000)
check(existsSync(join(bWorkspace, 'notes', 'from-a.md')) && readFileSync(join(bWorkspace, 'notes', 'from-a.md'), 'utf8').includes('Hello from A'), 'the file exists on B')

await scriptA('aio_read_file', { machine: 'B', workspace: 'default-workspace', path: 'notes/from-a.md' }, '读到了：Hello from A。')
await ask('读一下机器 B 上的 notes/from-a.md')
await a.getByText('轨迹', { exact: true }).first().click()
await a.waitForTimeout(1500)
const readCall = a.getByText(/aio_read_file/).first()
check(await readCall.count() > 0, 'agent called aio_read_file')
await readCall.click().catch(() => {})
await a.waitForTimeout(1000)
check((await a.locator('body').innerText()).includes('Hello from A'), 'the read result shows B\'s file content')
await shot(a, '5-a-read-b.png')
await a.getByText('对话', { exact: true }).first().click()

await scriptA('aio_read_file', { machine: 'B', workspace: 'default-workspace', path: '../../../../.credentials.yaml' }, '那个路径不在工作区里。')
await ask('读一下 B 工作区外的文件')
await a.waitForTimeout(2000)
check(sessionsMention('a', 'leaves the workspace directory') && sessionsMention('a', '"code":"outside-workspace"'), 'a path outside B\'s workspace is refused')

// 5. A's agent hands a task to B's agent; B's model answers and the answer comes back.
await scriptA('aio_ask_agent', { machine: 'B', workspace: 'default-workspace', task: '在你的工作区里运行构建并报告结果。' }, 'B 的 agent 报告：构建通过。')
await ask('让机器 B 的 agent 在它那边跑一次构建')
await (await approve()).click()
await a.waitForTimeout(8000)
await a.getByText('轨迹', { exact: true }).first().click()
await a.waitForTimeout(1500)
const askCall = a.getByText(/aio_ask_agent/).first()
await askCall.click().catch(() => {})
await a.waitForTimeout(1000)
check((await a.locator('body').innerText()).includes('B 的 agent：已在机器 B 上完成任务'), 'B\'s agent answered the task')
await shot(a, '6-a-ask-b-agent.png')

// 6. B revokes A; A can no longer reach it.
await aioPage(b)
await b.getByTestId('aio-peer').first().getByRole('button', { name: '吊销' }).click()
await b.waitForTimeout(1000)
check(await b.getByTestId('aio-peer').count() === 0, 'B revoked the pairing')
await aioPage(a)
await a.getByRole('button', { name: '刷新' }).click()
await a.waitForSelector('[data-testid="aio-machine"][data-status="unauthorized"]', { timeout: 20000 }).catch(() => {})
check(await a.locator('[data-testid="aio-machine"][data-status="unauthorized"]').count() === 1, 'A sees the pairing refused after revocation')
await shot(a, '7-a-revoked.png')

// 7. Secrets never leave the credential store: no token or relay key in logs, sessions, or storage.
const token = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString()).t
const relayKey = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString()).k
const leaks = []
for (const path of filesUnder(run)) {
  if (path.endsWith('.credentials.yaml') || path.endsWith('relay.key') || statSync(path).size > 20_000_000) continue
  const text = textOf(path)
  if (text.includes(token)) leaks.push(`${path} (token)`)
  if (text.includes(relayKey)) leaks.push(`${path} (relay key)`)
}
check(leaks.length === 0, `no token or relay key outside the credential store${leaks.length ? `: ${leaks.join(', ')}` : ''}`)

mock?.kill()
console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors')
await browser.close()
