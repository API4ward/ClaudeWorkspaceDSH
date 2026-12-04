/**
 * Model tools of the calculator app: `calc_read` and `calc_set_expression`.
 * They live apart from the Host service so a deployment can keep the page and
 * the `@calc` mention while withholding write access from agents.
 * @module @deepseek-ai/dsh-tool-calc
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-calc'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { InferValue } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-calc'
/** Services the tool plugin needs. */
export const inject = ['tools', 'calc']

/** The tool plugin takes no configuration. */
export type Config = Record<never, never>

/** Loader schema of the tool plugin. */
export const Config: z<Config> = z.object({})

const STATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    expression: { type: 'string', required: true },
    result: { type: 'number' },
    error: { type: 'string' },
  },
} as const

type StateValue = InferValue<typeof STATE_SCHEMA>

function view(snapshot: CalcSnapshot): StateValue {
  return {
    expression: snapshot.expression,
    ...snapshot.result === undefined ? {} : { result: snapshot.result },
    ...snapshot.error === undefined ? {} : { error: snapshot.error.message },
  }
}

function render(_args: unknown, value: StateValue) {
  const lines = [`Expression: ${value.expression === '' ? '(empty)' : value.expression}`]
  if (value.result !== undefined) lines.push(`Result: ${value.result}`)
  if (value.error !== undefined) lines.push(`Error: ${value.error}`)
  return [{ type: 'text' as const, text: lines.join('\n') }]
}

const output = { schema: STATE_SCHEMA, render }

/**
 * Register the calculator tools for the plugin's lifetime.
 * @param ctx - context carrying the tool registry and the calculator.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'calc_read',
    description: 'Read the calculator app the user sees: its current arithmetic expression and the result or error.',
    parameters: {},
    output,
    isConcurrencySafe: () => true,
    async execute() {
      return view(await ctx.calc.snapshot())
    },
  })), 'tool-calc: calc_read')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'calc_set_expression',
    description: 'Replace the calculator app\'s expression and evaluate it; the user sees the new expression. '
      + 'Supports numbers, + - * /, unary minus, and parentheses. An empty expression clears the calculator. '
      + 'An expression without a value (a syntax error or division by zero) is still set and its error is returned.',
    parameters: {
      expression: { type: 'string', required: true, description: 'The arithmetic expression, such as (2+3)*7.' },
    },
    output,
    async execute(args) {
      return view(await ctx.calc.set(args.expression, 'agent', true))
    },
  })), 'tool-calc: calc_set_expression')
}
