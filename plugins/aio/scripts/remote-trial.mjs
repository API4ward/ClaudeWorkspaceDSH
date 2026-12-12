// Drive the two-machine debug setup (remote.sh, DEBUG.md) through both web interfaces (dev only, not shipped):
//
//   node plugins/aio/scripts/remote-trial.mjs pair tools soak=20
//
// Phases, run in the order given:
//   pair        the local machine joins the standalone relay (URL and key from the remote kit), each side
//               issues a pairing code for the other and the other adds it (skipped when already online)
//   open        each side opens the other's interface once (在这里打开)
//   tools       the remote's agent (mock model, scripted per step) uses aio_list_files, aio_read_file,
//               aio_write_file, aio_upload_file, aio_download_file and aio_ask_agent on the local machine, and
//               a path outside the workspace is refused; with AIO_LOCAL_MOCK=1 the same the other way round
//   ask-real    the local machine's real model is asked in plain words to ask the remote's agent and to write a
//               file there (Desktop with the owner's model; the remote's mock answers)
//   soak=N      N minutes: both sides open the other's interface in turn (browser cache cleared), and both relay
//               connections are checked between loads; prints load times and the relay's disconnects
//   cleanup     deletes the aio-check/ files the steps wrote on both sides
//
// Reads the UI URLs from .dshw/run/remote/{local,remote}.url (remote.sh local url / remote.sh url) and the
// relay key over ssh, into memory only. Mock models: the remote's on :8142 (remote.sh tunnel up with
// AIO_MOCK=1 forwards the remote's :18142 to it), the local one on :8141 when AIO_LOCAL_MOCK=1.
// Prints no token, pairing code or relay key. Uses the Playwright copy inside ./DSH and the system Chrome.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { zstdDecompressSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const ws = join(here, '..', '..', '..')
const run = join(ws, '.dshw', 'run', 'remote')
const pnpmDir = join(ws, 'DSH', 'node_modules', '.pnpm')
const pw = readdirSync(pnpmDir).filter((d) => /^playwright@\d/.test(d)).sort().at(-1)
const { chromium } = createRequire(join(pnpmDir, pw, 'node_modules', 'playwright', 'package.json'))('playwright')

const env = process.env
const REMOTE = env.AIO_REMOTE ?? 'aws-london'
const REMOTE_DIR = env.AIO_REMOTE_DIR ?? 'aio-trial'
const REMOTE_NAME = env.AIO_REMOTE_NAME ?? REMOTE
const LOCAL_NAME = env.AIO_LOCAL_NAME ?? 'Mac'
const RELAY_PORT = env.AIO_RELAY_PORT ?? '7400'
const LOCAL_MOCK = env.AIO_LOCAL_MOCK === '1'
const LOCAL_KIT = env.AIO_LOCAL_KIT ?? join(run, 'trial-kit')
const LOCAL_ENV = env.AIO_LOCAL_ENV ?? 'desktop'
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)

const log = (...args) => { console.log(`${new Date().toISOString().slice(11, 19)}`, ...args) }
let failed = 0
const check = (ok, what) => { log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed += 1; return ok }

// --- the two sides ----------------------------------------------------------------------------------
const ssh = (script, input) => execFileSync('ssh', ['-o', 'BatchMode=yes', REMOTE, 'bash -l -s'], {
  input: `set -euo pipefail; K="$HOME/${REMOTE_DIR}/trial-kit"\n${script}`, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'inherit'],
  ...(input === undefined ? {} : {}),
})
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
const remoteIp = env.AIO_REMOTE_IP ?? ssh('tailscale ip -4 | head -1').trim()
const relayUrl = `ws://${remoteIp}:${RELAY_PORT}/aio-relay/v1`

/** Whether any session log under a directory holds a text (zstd session files decompressed). */
const mentionScript = `
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const [dir,b]=process.argv.slice(1);const needle=Buffer.from(b,'base64').toString('utf8');
const walk=(d)=>{let out=[];for(const n of fs.existsSync(d)?fs.readdirSync(d):[]){const p=path.join(d,n);const s=fs.statSync(p);if(s.isDirectory())out=out.concat(walk(p));else if(s.size<50e6)out.push(p)}return out};
const hit=walk(dir).some((f)=>{let t=fs.readFileSync(f);if(f.endsWith('.zstd')){try{t=zlib.zstdDecompressSync(t)}catch{return false}}return t.toString('utf8').includes(needle)});
console.log(hit?'yes':'no')`

const localHome = LOCAL_ENV === 'desktop' ? join(homedir(), '.dsh') : join(LOCAL_KIT, 'home')
const localWorkspace = env.AIO_LOCAL_WORKSPACE_DIR
  ?? (LOCAL_ENV === 'desktop' ? join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace') : join(localHome, 'documents', 'deepseek-harness', 'default-workspace'))

const sides = {
  local: {
    name: LOCAL_NAME,
    urlFile: join(run, 'local.url'),
    mockPort: LOCAL_MOCK ? 8141 : undefined,
    workspace: env.AIO_LOCAL_WORKSPACE ?? 'default-workspace',
    read: (rel) => { const p = join(localWorkspace, rel); return existsSync(p) ? readFileSync(p, 'utf8') : undefined },
    write: (rel, text) => { const p = join(localWorkspace, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text) },
    remove: (rel) => { rmSync(join(localWorkspace, rel), { recursive: true, force: true }) },
    mentions: (needle) => {
      const dir = join(localHome, 'sessions')
      return execFileSync(process.execPath, ['-e', mentionScript, dir, b64(needle)], { encoding: 'utf8' }).trim() === 'yes'
    },
  },
  remote: {
    name: REMOTE_NAME,
    urlFile: join(run, 'remote.url'),
    mockPort: 8142,
    workspace: env.AIO_REMOTE_WORKSPACE ?? 'default-workspace',
    dir: '$K/home/documents/deepseek-harness/default-workspace',
    read: (rel) => {
      const out = ssh(`f="$K/home/documents/deepseek-harness/default-workspace/"$(echo ${b64(rel)} | base64 -d); [ -f "$f" ] && { echo yes; cat "$f"; } || echo no`)
      return out.startsWith('yes\n') ? out.slice(4) : undefined
    },
    write: (rel, text) => { ssh(`f="$K/home/documents/deepseek-harness/default-workspace/"$(echo ${b64(rel)} | base64 -d); mkdir -p "$(dirname "$f")"; echo ${b64(text)} | base64 -d > "$f"`) },
    remove: (rel) => { ssh(`rm -rf "$K/home/documents/deepseek-harness/default-workspace/"$(echo ${b64(rel)} | base64 -d)`) },
    mentions: (needle) => ssh(`node -e ${shq(mentionScript)} "$K/home/sessions" ${b64(needle)}`).trim() === 'yes',
  },
}
function shq(s) { return `'${s.replace(/'/g, `'\\''`)}'` }
const other = (key) => (key === 'local' ? 'remote' : 'local')

// --- mock models ----------------------------------------------------------------------------------
// One small Messages-API server per port, in this process. Requests without tools (DSH's session-title
// request) get a fixed title; a request whose last message carries a tool result gets the step's final
// text; any other request gets the step's tool call (or the final text when the step has no tool).
const mocks = new Map()
function sse(response, events) {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
  const all = [{ type: 'message_start', message: { id: 'mock', type: 'message', role: 'assistant', model: 'mock-model', content: [], usage: { input_tokens: 3, output_tokens: 0 } } }, ...events, { type: 'message_stop' }]
  for (const event of all) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  response.end()
}
const textEvents = (text) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
]
const toolEvents = (name, args) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `mock-call-${Date.now()}`, name, input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } },
]
async function mock(port, options) { // options: { tool, args, text } or { text }
  let entry = mocks.get(port)
  if (!entry) {
    entry = { options }
    entry.server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk) => { body += chunk })
      request.on('end', () => {
        if (request.method !== 'POST' || !request.url.endsWith('/messages')) { response.writeHead(404); response.end(); return }
        let req = {}
        try { req = JSON.parse(body) } catch { /* not JSON: treated as a request without tools */ }
        const o = entry.options
        const last = req.messages?.at(-1)
        const hasToolResult = Array.isArray(last?.content) && last.content.some((block) => block.type === 'tool_result')
        if (!Array.isArray(req.tools) || req.tools.length === 0) sse(response, textEvents('aio check'))
        else if (o.tool && !hasToolResult) sse(response, toolEvents(o.tool, o.args))
        else sse(response, textEvents(o.text))
      })
    })
    await new Promise((resolve, reject) => { entry.server.once('error', reject); entry.server.listen(port, '127.0.0.1', resolve) })
    mocks.set(port, entry)
  }
  entry.options = options
}

// --- browser --------------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'chrome' })
const pages = {}
const cdps = {}
async function open(key) {
  const side = sides[key]
  const url = readFileSync(side.urlFile, 'utf8').trim()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  // No browser cache: every "open here" loads the other machine's interface over the link again.
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  cdps[key] = cdp
  await page.goto(url)
  await page.waitForTimeout(3000)
  const notice = page.getByRole('button', { name: '继续' })
  if (await notice.count()) { await notice.first().click(); await page.waitForTimeout(500) }
  // Without a model key DSH opens a "开始使用" dialog (log in or add a key) over the page.
  if (await page.getByText('开始使用', { exact: true }).count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500) }
  pages[key] = page
  return page
}
async function aioPage(key) {
  const page = pages[key]
  const back = page.getByRole('button', { name: '返回机器列表' })
  if (await back.count()) await back.first().click()
  await page.getByText('多机合一', { exact: true }).first().click()
  await page.getByText('允许其他机器连接', { exact: true }).first().waitFor()
  return page
}
const homeStatus = async (key) => {
  const status = pages[key].getByTestId('aio-home-status')
  return (await status.count()) ? (await status.first().innerText()).trim() : '(no relay set)'
}
const card = (key, name) => pages[key].locator('[data-testid="aio-machine"]').filter({ has: pages[key].getByText(name, { exact: true }) })
async function cardStatus(key, name) {
  const c = card(key, name)
  return (await c.count()) ? c.first().getAttribute('data-status') : 'missing'
}
async function waitFor(what, fn, timeoutMs, everyMs = 1000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > end) throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s: ${what}`)
    await new Promise((resolve) => { setTimeout(resolve, everyMs) })
  }
}

// --- phases -----------------------------------------------------------------------------------------
async function pair() {
  const relayKey = ssh('cat "$K/relay.key"').trim()
  // The local machine is a slaver: it is reachable through the standalone relay.
  let page = await aioPage('local')
  // Saving the relay again reconnects, so only when it is not already this relay ("通过外部中继 <host>:<port>") and online.
  const usesRelay = (await page.getByText(`通过外部中继 ${remoteIp}:${RELAY_PORT}`).count()) > 0
  if (!usesRelay || !/已连接/.test(await homeStatus('local'))) {
    await page.getByLabel('中继地址（wss://…）').fill(relayUrl)
    await page.getByLabel('中继访问密钥').fill(relayKey)
    await page.getByRole('button', { name: '使用这个中继' }).click()
    await waitFor('the local machine online on the relay', async () => {
      await page.getByRole('button', { name: '刷新' }).click()
      return /已连接/.test(await homeStatus('local'))
    }, 90_000, 3000)
  }
  check(/已连接/.test(await homeStatus('local')), `${LOCAL_NAME}: ${await homeStatus('local')}`)
  await aioPage('remote')
  check(/已连接/.test(await homeStatus('remote')), `${REMOTE_NAME}: ${await homeStatus('remote')}`)

  for (const [a, b] of [['remote', 'local'], ['local', 'remote']]) {
    const A = sides[a], B = sides[b]
    await aioPage(a)
    await pages[a].getByRole('button', { name: '刷新' }).click()
    await pages[a].waitForTimeout(3000)
    let status = await cardStatus(a, B.name)
    if (status === 'online') { check(true, `${A.name} already has ${B.name} online`); continue }
    if (status !== 'missing') {
      log(`${A.name} has ${B.name} as '${status}': removing it and pairing again`)
      await card(a, B.name).first().getByRole('button', { name: '移除' }).click()
      await pages[a].waitForTimeout(1500)
    }
    const pb = await aioPage(b)
    // B revokes the older pairings it issued for this name (an earlier install of A).
    const stale = pb.getByTestId('aio-peer').filter({ hasText: A.name })
    for (let n = await stale.count(); n > 0; n -= 1) {
      await stale.first().getByRole('button', { name: '吊销' }).click()
      await pb.waitForTimeout(1500)
      log(`${B.name} revoked an older pairing for ${A.name}`)
    }
    await pb.getByLabel('对方机器的名字').fill(A.name)
    await pb.getByRole('button', { name: '生成配对码' }).click()
    await pb.getByTestId('aio-pairing-code').waitFor()
    const code = await pb.getByTestId('aio-pairing-code').inputValue()
    await pb.getByRole('button', { name: '完成' }).click()
    const pa = await aioPage(a)
    await pa.getByLabel('配对码').fill(code)
    await pa.getByRole('button', { name: '添加', exact: true }).click()
    const t0 = Date.now()
    status = await waitFor(`${A.name} adds ${B.name}`, async () => {
      const s = await cardStatus(a, B.name)
      return s === 'online' ? s : undefined
    }, 120_000).catch((error) => String(error.message))
    check(status === 'online', `${A.name} added ${B.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
  }
}

async function openOther(a, timeoutMs = 300_000) {
  const A = sides[a], B = sides[other(a)]
  const page = await aioPage(a)
  const c = card(a, B.name)
  if ((await cardStatus(a, B.name)) !== 'online') {
    await page.getByRole('button', { name: '刷新' }).click()
    await waitFor(`${B.name} online on ${A.name}`, async () => (await cardStatus(a, B.name)) === 'online', 60_000)
  }
  // setCacheDisabled alone still let later loads come from the cache (under 1 MB over the link per load).
  await cdps[a].send('Network.clearBrowserCache')
  const t0 = Date.now()
  await c.first().getByRole('button', { name: '在这里打开' }).click()
  const frame = page.frameLocator('[data-testid="aio-frame"]')
  await frame.getByText('新会话', { exact: true }).first().waitFor({ timeout: timeoutMs })
  const seconds = (Date.now() - t0) / 1000
  await page.getByRole('button', { name: '返回机器列表' }).click()
  return seconds
}

async function openBoth() {
  for (const a of ['local', 'remote']) {
    const s = await openOther(a).catch((error) => { check(false, `${sides[a].name} opens ${sides[other(a)].name}: ${error.message.split('\n')[0]}`) })
    if (s !== undefined) check(true, `${sides[a].name} shows ${sides[other(a)].name}'s interface (${s.toFixed(1)} s)`)
  }
}

async function newSession(a, prompt) {
  const page = pages[a]
  const back = page.getByRole('button', { name: '返回机器列表' })
  if (await back.count()) await back.first().click()
  await page.getByText('新会话', { exact: true }).first().click()
  await page.waitForTimeout(1500)
  await page.locator('[contenteditable="true"], textarea').first().click()
  await page.keyboard.type(prompt)
  await page.keyboard.press('Enter')
}
/** Approve whatever asks until done() holds. */
async function until(a, what, done, timeoutMs = 240_000) {
  const page = pages[a]
  const t0 = Date.now()
  await waitFor(what, async () => {
    const allow = page.getByRole('button', { name: '允许一次' })
    if (await allow.count()) await allow.first().click().catch(() => {})
    return done()
  }, timeoutMs, 2000)
  return (Date.now() - t0) / 1000
}

async function tools(a) {
  const A = sides[a], B = sides[other(a)]
  if (A.mockPort === undefined) { log(`skip tools from ${A.name}: its model is not a mock (AIO_LOCAL_MOCK=1 for a CLI rehearsal)`); return }
  const dir = `aio-check/${stamp}-${a}`
  const onB = `${dir}/on-b.txt`, onA = `${dir}/on-a.txt`
  B.write(onB, `content on ${B.name} ${stamp}\n`)
  A.write(onA, `upload from ${A.name} ${stamp}\n`)
  const step = async (label, tool, args, verify, bAnswer) => {
    const done = `STEP-DONE ${label} ${stamp}`
    await mock(A.mockPort, { tool, args, text: done })
    if (B.mockPort !== undefined) await mock(B.mockPort, { text: bAnswer ?? `${B.name} agent reply ${stamp}` })
    await newSession(a, `${label}: ${tool} on ${B.name}`)
    try {
      const s = await until(a, `${label} done`, async () => (await pages[a].getByText(done).count()) > 0 && verify())
      check(true, `${A.name} → ${B.name}: ${label} (${tool}, ${s.toFixed(1)} s)`)
    } catch (error) {
      check(false, `${A.name} → ${B.name}: ${label} (${tool}): ${error.message.split('\n')[0]}`)
    }
  }
  const W = B.workspace
  await step('list', 'aio_list_files', { machine: B.name, workspace: W, path: dir }, () => A.mentions(`on-b.txt`) )
  await step('read', 'aio_read_file', { machine: B.name, workspace: W, path: onB }, () => A.mentions(`content on ${B.name} ${stamp}`))
  await step('write', 'aio_write_file', { machine: B.name, workspace: W, path: `${dir}/written.md`, content: `written by ${A.name} ${stamp}\n` },
    () => B.read(`${dir}/written.md`)?.includes(`written by ${A.name} ${stamp}`))
  await step('upload', 'aio_upload_file', { machine: B.name, workspace: W, localPath: onA, remotePath: `${dir}/uploaded.txt` },
    () => B.read(`${dir}/uploaded.txt`)?.includes(`upload from ${A.name} ${stamp}`))
  await step('download', 'aio_download_file', { machine: B.name, workspace: W, remotePath: onB, localPath: `${dir}/downloaded.txt` },
    () => A.read(`${dir}/downloaded.txt`)?.includes(`content on ${B.name} ${stamp}`))
  await step('outside', 'aio_read_file', { machine: B.name, workspace: W, path: '../outside.txt' }, () => A.mentions('leaves the workspace directory'))
  if (B.mockPort !== undefined) {
    await step('ask', 'aio_ask_agent', { machine: B.name, workspace: W, task: `Reply with: ${B.name} agent reply ${stamp}` },
      () => A.mentions(`${B.name} agent reply ${stamp}`))
  } else {
    await step('ask', 'aio_ask_agent', { machine: B.name, workspace: W, task: `Reply with exactly this line and nothing else: ASK-OK ${stamp}` },
      () => A.mentions(`ASK-OK ${stamp}`))
  }
}

async function askReal() {
  // The local machine's own (real) model, asked in plain words; the remote's mock answers as its agent.
  const A = sides.local, B = sides.remote
  const dir = `aio-check/${stamp}-real`
  await mock(B.mockPort, { text: `REMOTE-AGENT-OK ${stamp}` })
  await newSession('local', `请用 aio_ask_agent 工具让机器 ${B.name} 的 agent（工作区 ${B.workspace}）回复一句话，然后把它的原话告诉我。`)
  try {
    const s = await until('local', 'ask the remote agent', () => A.mentions(`REMOTE-AGENT-OK ${stamp}`), 300_000)
    check(true, `${A.name} (real model) asked ${B.name}'s agent (${s.toFixed(1)} s)`)
  } catch (error) { check(false, `${A.name} (real model) asked ${B.name}'s agent: ${error.message}`) }
  await newSession('local', `请用 aio_write_file 在机器 ${B.name} 的工作区 ${B.workspace} 里写文件 ${dir}/real.md，内容是一行：hello ${stamp}`)
  try {
    const s = await until('local', 'write on the remote', () => B.read(`${dir}/real.md`)?.includes(`hello ${stamp}`), 300_000)
    check(true, `${A.name} (real model) wrote ${dir}/real.md on ${B.name} (${s.toFixed(1)} s)`)
  } catch (error) { check(false, `${A.name} (real model) write on ${B.name}: ${error.message}`) }
}

function relayEvents() {
  return ssh(`grep -hE "relay: m[0-9a-f]+ (connected|disconnected)" "$K/logs/relay.log" "$K"/logs/dsh-*.log 2>/dev/null | wc -l; grep -hE "disconnected" "$K/logs/relay.log" "$K"/logs/dsh-*.log 2>/dev/null | wc -l`).trim().split(/\s+/).map(Number)
}
function relayDisconnectsSince(iso) {
  return ssh(`grep -hE "disconnected" "$K/logs/relay.log" "$K"/logs/dsh-*.log 2>/dev/null | awk -v t=${iso} '$1 >= t' || true`).trim()
}

/** Bytes this machine sent to and received from the remote over Tailscale (tailscale status), if available. */
function tailnetBytes() {
  for (const cli of [env.AIO_TAILSCALE, '/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale'].filter(Boolean)) {
    try {
      const line = execFileSync(cli, ['status'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').find((l) => l.startsWith(`${remoteIp} `)) ?? ''
      const m = line.match(/tx (\d+) rx (\d+)/)
      return m ? { tx: Number(m[1]), rx: Number(m[2]), path: line.match(/(relay "[^"]+"|direct [^,\s]+)/)?.[0] ?? '?' } : undefined
    } catch { /* this CLI is not here: try the next */ }
  }
  return undefined
}
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`

async function soak(minutes) {
  const startIso = new Date().toISOString()
  const t0 = Date.now()
  const loads = { local: [], remote: [] }
  let checks = 0, offline = 0, i = 0
  const bytes0 = tailnetBytes()
  log(`soak for ${minutes} min from ${startIso}; relay events so far: ${relayEvents().join(' total, ')} disconnects; tailnet path ${bytes0?.path ?? 'unknown'}`)
  while (Date.now() - t0 < minutes * 60_000) {
    const a = i % 2 === 0 ? 'local' : 'remote'
    i += 1
    try {
      const before = tailnetBytes()
      const s = await openOther(a)
      loads[a].push(s)
      const after = tailnetBytes()
      const moved = before && after ? `; tailnet tx ${mb(after.tx - before.tx)} rx ${mb(after.rx - before.rx)}` : ''
      log(`load ${i}: ${sides[a].name} opened ${sides[other(a)].name} in ${s.toFixed(1)} s${moved}`)
    } catch (error) {
      check(false, `load ${i}: ${sides[a].name} opening ${sides[other(a)].name}: ${error.message.split('\n')[0]}`)
    }
    for (const k of ['local', 'remote']) {
      await aioPage(k)
      await pages[k].getByRole('button', { name: '刷新' }).click()
      await pages[k].waitForTimeout(2500)
      checks += 1
      const home = await homeStatus(k)
      const peer = await cardStatus(k, sides[other(k)].name)
      if (!/已连接/.test(home) || peer !== 'online') { offline += 1; log(`  ${sides[k].name}: ${home}; ${sides[other(k)].name} ${peer}`) }
    }
    await pages.local.waitForTimeout(15_000)
  }
  const minutesRun = (Date.now() - t0) / 60_000
  const stats = (xs) => xs.length ? `${xs.length} loads, ${Math.min(...xs).toFixed(1)}–${Math.max(...xs).toFixed(1)} s, mean ${(xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(1)} s` : 'no loads'
  log(`soak: ${minutesRun.toFixed(1)} min; ${sides.local.name} → ${sides.remote.name}: ${stats(loads.local)}; ${sides.remote.name} → ${sides.local.name}: ${stats(loads.remote)}`)
  const bytes1 = tailnetBytes()
  if (bytes0 && bytes1) log(`tailnet during the soak: tx ${mb(bytes1.tx - bytes0.tx)}, rx ${mb(bytes1.rx - bytes0.rx)}; path ${bytes1.path}`)
  const drops = relayDisconnectsSince(startIso)
  check(drops === '', `no relay disconnects during the soak${drops ? `:\n${drops}` : ''}`)
  check(offline === 0, `both machines online at every check (${checks} checks, ${offline} not)`)
}

function cleanup() {
  for (const k of ['local', 'remote']) sides[k].remove('aio-check')
  log('removed aio-check/ on both sides')
}

// --- main ---------------------------------------------------------------------------------------------
const phases = process.argv.slice(2)
if (phases.length === 0) { console.error('usage: remote-trial.mjs pair|open|tools|ask-real|soak=N|cleanup ...'); process.exit(2) }
try {
  log(`relay ${relayUrl}; ${LOCAL_NAME} (${LOCAL_ENV}${LOCAL_MOCK ? ', mock model' : ''}) ↔ ${REMOTE_NAME}`)
  await open('local')
  await open('remote')
  for (const phase of phases) {
    log(`== ${phase}`)
    if (phase === 'pair') await pair()
    else if (phase === 'open') await openBoth()
    else if (phase === 'tools') { await tools('remote'); await tools('local') }
    else if (phase === 'ask-real') await askReal()
    else if (phase.startsWith('soak')) await soak(Number(phase.split('=')[1] ?? 16))
    else if (phase === 'cleanup') cleanup()
    else throw new Error(`unknown phase ${phase}`)
  }
} catch (error) {
  check(false, String(error?.stack ?? error).split('\n').slice(0, 3).join(' | '))
  // Screenshots of both pages for the failure (local, untracked; a pairing code may be on them).
  for (const [k, page] of Object.entries(pages)) await page.screenshot({ path: join(run, `fail-${k}.png`) }).catch(() => {})
  log(`screenshots: ${join(run, 'fail-{local,remote}.png')}`)
} finally {
  for (const entry of mocks.values()) entry.server.close()
  await browser.close()
}
log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
