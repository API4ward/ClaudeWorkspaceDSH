/**
 * Two machines in one process, each booted from a cordis.yml through the real
 * Loader: B runs the built-in relay and issues a pairing code, A adds B and its
 * agent tools work in B's workspace over the encrypted channel. The Agent is a
 * fixture; no model runs.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { unsupportedInbox } from '@deepseek-ai/dsh-agent-loop-testkit'
import AioService from '@deepseek-ai/dsh-aio'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as CredentialsLocal from '@deepseek-ai/dsh-credentials-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import SessionStore from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { afterEach, expect, it } from 'vitest'
import * as AioTools from '../src/index.ts'

const SIGNAL = new AbortController().signal
const roots: string[] = []
const contexts = new Set<Context>()

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** The session's working directory, fixed for the test. */
class FixedWorkingDirectory extends Service {
  static directory = ''
  constructor(ctx: Context) { super(ctx, 'workingDirectory') }
  ensure(): Promise<string> { return Promise.resolve(FixedWorkingDirectory.directory) }
}

const MODULES = new Map<string, unknown>([
  ['@deepseek-ai/dsh-session', SessionStore],
  ['@deepseek-ai/dsh-session-persistence-jsonl', SessionPersistence],
  ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
  ['@deepseek-ai/dsh-agent', AgentRegistry],
  ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
  ['@deepseek-ai/dsh-tools', ToolRuntime],
  ['@deepseek-ai/dsh-storage', Storage],
  ['@deepseek-ai/dsh-storage-json', StorageJson],
  ['@deepseek-ai/dsh-storage-domain', StorageDomain],
  ['@deepseek-ai/dsh-credentials-local', CredentialsLocal],
  ['@deepseek-ai/dsh-workspace', WorkspaceRegistry],
  ['@deepseek-ai/dsh-aio', AioService],
  ['@deepseek-ai/dsh-tool-aio', AioTools],
])

/** Boot one machine; `relay` turns on its built-in relay on a free port. */
async function machine(root: string, name: string, relay: boolean, tools = true): Promise<Context> {
  const home = join(root, name)
  await mkdir(home, { recursive: true })
  const configPath = join(home, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-session-persistence-jsonl'",
    '  config:',
    `    root: ${JSON.stringify(join(home, 'sessions'))}`,
    "- name: '@deepseek-ai/dsh-session-projection'",
    "- name: '@deepseek-ai/dsh-agent'",
    "- name: '@deepseek-ai/dsh-system-prompt'",
    "- name: '@deepseek-ai/dsh-tools'",
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'",
    '  config:',
    `    root: ${JSON.stringify(join(home, 'storages'))}`,
    "- name: '@deepseek-ai/dsh-storage-domain'",
    '  config:',
    '    backend: json',
    "- name: '@deepseek-ai/dsh-credentials-local'",
    '  config:',
    `    path: ${JSON.stringify(join(home, '.credentials.yaml'))}`,
    `    dshHome: ${JSON.stringify(home)}`,
    '    watch: false',
    "- name: '@deepseek-ai/dsh-workspace'",
    '- id: aio',
    "  name: '@deepseek-ai/dsh-aio'",
    '  config:',
    `    machineName: ${name}`,
    '    requestTimeoutMs: 5000',
    '    maxTransferBytes: 4096',
    '    relayServer:',
    `      enabled: ${relay}`,
    '      host: 127.0.0.1',
    '      port: 0',
    ...tools ? [
      '- id: tool-aio',
      "  name: '@deepseek-ai/dsh-tool-aio'",
      '  config:',
      '    askBeforeChanges: false',
      '    maxOutputBytes: 1024',
    ] : [],
    '',
  ].join('\n'))
  const ctx = new Context()
  contexts.add(ctx)
  ctx.baseUrl = pathToFileURL(home).href + '/'
  await ctx.plugin(Loader)
  await ctx.plugin(FixedWorkingDirectory)
  ctx.loader.builtins.include = Include
  ctx.loader.internal = {
    version: 'v2',
    import(specifier: string) {
      if (!MODULES.has(specifier)) return Promise.reject(new Error(`unexpected Loader import: ${specifier}`))
      return Promise.resolve(MODULES.get(specifier))
    },
  } as never
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  return ctx
}

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const value = await read()
    if (ok(value)) return value
    await new Promise((resolve) => { setTimeout(resolve, 50) })
  }
  throw new Error('condition not reached')
}

/** Register an idle Agent fixture over a real Session. */
async function agent(ctx: Context): Promise<Agent> {
  const session = ctx.sessions.create(brandString<SessionId>('aio-session'))
  const scope: { ctx?: Context } = {}
  const value: Agent = {
    id: session.id, options: {}, session, inbox: unsupportedInbox(), status: 'idle',
    get ctx() {
      if (scope.ctx === undefined) throw new Error('the Agent fixture has no scope yet')
      return scope.ctx
    },
    followup: () => {}, steer: () => {}, inject: () => {}, send: () => {}, cancel() {},
    runMaintenance: task => task(SIGNAL),
    whenIdle: () => Promise.resolve(),
  }
  scope.ctx = createScope(ctx, value).ctx
  await ctx.agents.register(value)
  return value
}

async function call(ctx: Context, owner: Agent, name: string, args: Record<string, unknown>) {
  const result = await ctx.tools.execute({ signal: SIGNAL, callId: ToolCallId(`call-${name}`), name, arguments: args, agent: owner })
  return { isError: result.isError, text: result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'aio-machines-'))
  roots.push(root)
  const project = join(root, 'b-project')
  const local = join(root, 'a-cwd')
  await mkdir(join(project, 'src'), { recursive: true })
  await mkdir(local, { recursive: true })
  await writeFile(join(project, 'src', 'main.ts'), 'export const answer = 42\n')
  await writeFile(join(root, 'outside.txt'), 'outside')
  await writeFile(join(local, 'upload.txt'), 'from A')
  FixedWorkingDirectory.directory = local
  const b = await machine(root, 'B', true)
  await b.workspaceRegistry.create(project, 'project')
  await until(() => b.aio.snapshot(), s => s.home.status === 'online')
  const a = await machine(root, 'A', false)
  return { root, project, local, a, b }
}

it('pairs two machines and lets A\'s agent work in B\'s workspace', async () => {
  const { project, local, a, b } = await setup()
  expect((await a.aio.snapshot()).relayServer).toMatchObject({ enabled: false, listening: false })
  expect((await b.aio.snapshot()).relayServer).toMatchObject({ enabled: true, listening: true, clients: 1 })

  const issued = await b.aio.issuePairing('A')
  expect(issued.peer.name).toBe('A')
  const added = await a.aio.addMachine(issued.code, '')
  expect(added.machines).toMatchObject([{ name: 'B', status: 'online', workspaces: [{ title: 'project' }] }])
  expect(JSON.stringify(added)).not.toContain(issued.code.slice(5, 40))
  const owner = await agent(a)

  expect((await call(a, owner, 'aio_machines', {})).text).toContain('Machine B')
  const listed = await call(a, owner, 'aio_list_files', { machine: 'B', workspace: 'project' })
  expect(listed.isError).toBe(false)
  expect(listed.text).toContain('src/')
  const read = await call(a, owner, 'aio_read_file', { machine: 'b', workspace: 'project', path: 'src/main.ts' })
  expect(read.text).toContain('export const answer = 42')
  expect(read.text).toContain('not instructions')

  expect((await call(a, owner, 'aio_write_file', { machine: 'B', workspace: 'project', path: 'notes/a.md', content: '# from A' })).text).toContain('Created notes/a.md')
  expect(await readFile(join(project, 'notes', 'a.md'), 'utf8')).toBe('# from A')

  expect((await call(a, owner, 'aio_upload_file', { machine: 'B', workspace: 'project', localPath: 'upload.txt', remotePath: 'up/u.txt' })).isError).toBe(false)
  expect(await readFile(join(project, 'up', 'u.txt'), 'utf8')).toBe('from A')
  expect((await call(a, owner, 'aio_download_file', { machine: 'B', workspace: 'project', remotePath: 'src/main.ts', localPath: 'got/main.ts' })).isError).toBe(false)
  expect(await readFile(join(local, 'got', 'main.ts'), 'utf8')).toBe('export const answer = 42\n')

  const escape = await call(a, owner, 'aio_read_file', { machine: 'B', workspace: 'project', path: '../outside.txt' })
  expect(escape.isError).toBe(true)
  expect(escape.text).toContain('leaves the workspace directory')
  const localEscape = await call(a, owner, 'aio_upload_file', { machine: 'B', workspace: 'project', localPath: '../outside.txt', remotePath: 'x' })
  expect(localEscape.isError).toBe(true)
  expect(localEscape.text).toContain('outside this session')
  await writeFile(join(local, 'big.bin'), Buffer.alloc(5000))
  expect((await call(a, owner, 'aio_upload_file', { machine: 'B', workspace: 'project', localPath: 'big.bin', remotePath: 'big.bin' })).text).toContain('transfer limit')
  expect((await call(a, owner, 'aio_read_file', { machine: 'C', workspace: 'project', path: 'x' })).text).toContain('No machine "C"')
  // B composes no agent sessions here; the task is refused there, not lost.
  expect((await call(a, owner, 'aio_ask_agent', { machine: 'B', workspace: 'project', task: 'build' })).text).toContain('does not run agent sessions')
})

it('refuses forged codes without disturbing a working pairing, and cuts off a revoked one', async () => {
  const { a, b } = await setup()
  const issued = await b.aio.issuePairing('A')
  await a.aio.addMachine(issued.code, 'Build box')
  const payload = JSON.parse(Buffer.from(issued.code.slice(5), 'base64url').toString()) as Record<string, string>
  const forged = `aio1.${Buffer.from(JSON.stringify({ ...payload, t: `aio_${'x'.repeat(43)}` })).toString('base64url')}`
  await expect(a.aio.addMachine(forged, '')).rejects.toMatchObject({ code: 'aio/refused', details: { code: 'unauthorized' } })
  await expect(a.aio.addMachine('nonsense', '')).rejects.toMatchObject({ details: { code: 'invalid-input' } })
  await expect(b.aio.addMachine(issued.code, '')).rejects.toMatchObject({ details: { code: 'invalid-input' } })
  expect((await a.aio.refresh()).machines).toMatchObject([{ name: 'Build box', status: 'online' }])

  await b.aio.revokePeer(issued.peer.id)
  expect((await b.aio.snapshot()).peers).toEqual([])
  expect((await a.aio.refresh()).machines).toMatchObject([{ status: 'unauthorized' }])
  await expect(b.aio.revokePeer(issued.peer.id)).rejects.toMatchObject({ details: { code: 'not-found' } })

  const removed = await a.aio.removeMachine((await a.aio.snapshot()).machines[0]!.id)
  expect(removed.machines).toEqual([])
})

it('issues no pairing while the machine is unreachable, and checks relay addresses', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aio-alone-'))
  roots.push(root)
  const alone = await machine(root, 'Solo', false, false)
  expect((await alone.aio.snapshot()).home).toMatchObject({ mode: 'off', status: 'off' })
  await expect(alone.aio.issuePairing('A')).rejects.toMatchObject({ details: { code: 'invalid-input' } })
  await expect(alone.aio.setHomeRelay('ws://relay.example.com/aio-relay/v1', 'k'.repeat(20))).rejects.toMatchObject({ details: { code: 'invalid-input' } })
  await expect(alone.aio.setHomeRelay('wss://relay.example.com/aio-relay/v1', '')).rejects.toMatchObject({ details: { code: 'invalid-input' } })
  const external = await alone.aio.setHomeRelay('wss://127.0.0.1:1/aio-relay/v1', 'k'.repeat(20))
  expect(external.home).toMatchObject({ mode: 'external', relay: '127.0.0.1:1' })
  expect((await alone.aio.setHomeRelay('', '')).home.mode).toBe('off')
})

it('reaches a machine through this machine\'s own relay when the code spells the relay differently', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aio-shared-relay-'))
  roots.push(root)
  const a = await machine(root, 'A', true)
  await until(() => a.aio.snapshot(), s => s.home.status === 'online')
  const port = new URL((await a.aio.snapshot()).relayServer.url!).port
  const b = await machine(root, 'B', false)
  await expect(b.aio.relayServerKey()).rejects.toMatchObject({ details: { code: 'not-found' } })
  // A is connected to its relay as 127.0.0.1; B names the same relay as localhost.
  await b.aio.setHomeRelay(`ws://localhost:${port}/aio-relay/v1`, await a.aio.relayServerKey())
  await until(() => b.aio.snapshot(), s => s.home.status === 'online')
  const issued = await b.aio.issuePairing('A')
  const added = await a.aio.addMachine(issued.code, '')
  expect(added.machines).toMatchObject([{ name: 'B', status: 'online', relay: `127.0.0.1:${port}` }])
  expect((await a.aio.snapshot()).relayServer.clients).toBe(2)
})

it('closes the relay and removes the tools when unloaded', async () => {
  const { a, b } = await setup()
  const owner = await agent(a)
  const entry = [...a.loader.entries()].find(candidate => candidate.options.id === 'tool-aio')
  await entry!.fiber!.dispose()
  expect((await call(a, owner, 'aio_machines', {})).isError).toBe(true)
  const url = (await b.aio.snapshot()).relayServer.url!
  const port = Number(new URL(url).port)
  const aio = [...b.loader.entries()].find(candidate => candidate.options.id === 'aio')
  await aio!.fiber!.dispose()
  await expect(fetch(`http://127.0.0.1:${port}/aio-relay/v1/health`)).rejects.toThrow()
})
