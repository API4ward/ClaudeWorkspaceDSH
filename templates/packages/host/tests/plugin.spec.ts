/**
 * __TITLE_EN__ under a bare Context. TODO: add the production agent loop harness
 * (see docs/dsh/testing-and-quality.md: MockAdapter, textResponse, toolCallResponse)
 * and a Loader composition test (docs/dsh/testing-and-quality.md).
 */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'

const contexts = new Set<Context>()

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
})

it.todo('exposes the snapshot through the __CAMEL__ Remote namespace')
it.todo('registers its tools and removes them when the plugin unloads')
it.todo('boots from cordis.yml and keeps its state across a restart')

it('creates a context', () => {
  const ctx = new Context()
  contexts.add(ctx)
  expect(ctx).toBeDefined()
})
