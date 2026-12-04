/**
 * The calculator and its tools booted from a cordis.yml through the real Loader, over the real tool runtime,
 * Session store, and JSON storage. The Agent is a fixture; no model runs.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { unsupportedInbox } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CalcService from '@deepseek-ai/dsh-calc'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import SessionStore from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, expect, it } from 'vitest'
import * as CalcTools from '../src/index.ts'

const SIGNAL = new AbortController().signal
const roots: string[] = []
const contexts = new Set<Context>()

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** Boot a cordis.yml with the calculator and its tools; reuse `root` to reopen stored state. */
async function boot(root: string): Promise<Context> {
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-session-projection'",
    "- name: '@deepseek-ai/dsh-agent'",
    "- name: '@deepseek-ai/dsh-system-prompt'",
    "- name: '@deepseek-ai/dsh-tools'",
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'",
    '  config:',
    `    root: ${JSON.stringify(join(root, 'storages'))}`,
    "- name: '@deepseek-ai/dsh-storage-domain'",
    '  config:',
    '    backend: json',
    '- id: calc',
    "  name: '@deepseek-ai/dsh-calc'",
    '  config:',
    '    historyLimit: 5',
    '- id: tool-calc',
    "  name: '@deepseek-ai/dsh-tool-calc'",
    '',
  ].join('\n'))

  const ctx = new Context()
  contexts.add(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-storage', Storage],
    ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain],
    ['@deepseek-ai/dsh-calc', CalcService],
    ['@deepseek-ai/dsh-tool-calc', CalcTools],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as never
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  return ctx
}

/** Register an idle Agent fixture over a real Session. */
async function agent(ctx: Context): Promise<Agent> {
  const session = ctx.sessions.create(brandString<SessionId>('calc-session'))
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

/** Run one tool call and return the text the model reads. */
async function call(ctx: Context, owner: Agent, name: string, args: Record<string, unknown>) {
  const result = await ctx.tools.execute({
    signal: SIGNAL, callId: ToolCallId(`call-${name}`), name, arguments: args, agent: owner,
  })
  return { isError: result.isError, text: result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') }
}

it('lets the model set and read the expression, and keeps the change across a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-calc-loader-'))
  roots.push(root)
  const first = await boot(root)
  const owner = await agent(first)

  expect(await call(first, owner, 'calc_read', {})).toEqual({ isError: false, text: 'Expression: (empty)' })
  expect(await call(first, owner, 'calc_set_expression', { expression: '(2+3)*7' })).toEqual({ isError: false, text: 'Expression: (2+3)*7\nResult: 35' })
  expect(await call(first, owner, 'calc_set_expression', { expression: '2/0' })).toEqual({ isError: false, text: 'Expression: 2/0\nError: Division by zero.' })
  expect((await first.calc.snapshot()).history).toMatchObject([{ expression: '(2+3)*7', result: 35 }])
  await first.calc.set('1+2', 'user', false)
  expect(await call(first, owner, 'calc_read', {})).toEqual({ isError: false, text: 'Expression: 1+2\nResult: 3' })
  await first.fiber.dispose()
  contexts.delete(first)

  const second = await boot(root)
  expect(await second.calc.snapshot()).toMatchObject({ expression: '1+2', result: 3, updatedBy: 'user', history: [{ expression: '(2+3)*7' }] })
})

it('lets reads run in parallel and keeps writes exclusive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-calc-loader-'))
  roots.push(root)
  const ctx = await boot(root)
  const mode = (name: string) => ctx.tools.executionMode({ signal: SIGNAL, callId: ToolCallId('c1'), name, arguments: {} })
  expect(mode('calc_read')).toEqual({ kind: 'parallel' })
  expect(mode('calc_set_expression')).toEqual({ kind: 'exclusive' })
})

it('returns a tool error for an expression over the length limit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-calc-loader-'))
  roots.push(root)
  const ctx = await boot(root)
  const owner = await agent(ctx)
  const result = await call(ctx, owner, 'calc_set_expression', { expression: '1'.repeat(201) })
  expect(result.isError).toBe(true)
  expect(result.text).toContain('longer than 200 characters')
})

it('removes the tools when the tool plugin unloads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-calc-loader-'))
  roots.push(root)
  const ctx = await boot(root)
  const owner = await agent(ctx)
  expect((await call(ctx, owner, 'calc_read', {})).isError).toBe(false)
  const entry = [...ctx.loader.entries()].find(candidate => candidate.options.id === 'tool-calc')
  await entry!.fiber!.dispose()
  expect((await call(ctx, owner, 'calc_read', {})).isError).toBe(true)
  expect((await call(ctx, owner, 'calc_set_expression', { expression: '1' })).isError).toBe(true)
  expect(ctx.get('calc')).toBeDefined()
})
