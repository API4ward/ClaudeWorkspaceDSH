/**
 * Model tools of __TITLE_EN__. TODO: state which Sessions see them and why they live apart from the Host service.
 * @module __PKG_TOOL__
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { InferValue } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-__NAME__'
/** Services the tool plugin needs. */
export const inject = ['tools']

/** The tool plugin takes no configuration yet. */
export type Config = Record<never, never>

/** Loader schema of the tool plugin. */
export const Config: z<Config> = z.object({})

/** TODO: the value the model reads; task concepts only. */
const STATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string', required: true },
  },
} as const

const output = {
  schema: STATE_SCHEMA,
  render: (_args: unknown, value: InferValue<typeof STATE_SCHEMA>) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}

/**
 * Register the __TITLE_EN__ tools for the plugin's lifetime.
 * @param ctx - context carrying the tool registry.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.tools.register(defineTool({
    name: '__SNAKE___read',
    description: 'TODO: what the tool returns, in task terms only.',
    parameters: {},
    output,
    isConcurrencySafe: () => true,
    execute() {
      return Promise.resolve({ summary: 'TODO' })
    },
  })))
}
