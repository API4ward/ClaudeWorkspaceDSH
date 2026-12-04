/**
 * Calculator app: one global arithmetic expression, its value, and a history
 * of evaluated expressions, kept across restarts. The page reads and edits it
 * through the `calc` Remote namespace; the `tool-calc` plugin gives agents
 * `calc_read` and `calc_set_expression`; and a user message that mentions
 * `@calc` is followed by a logged snapshot of the calculator for the model.
 * @module @deepseek-ai/dsh-calc
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { CalcError } from './errors.ts'
import { evaluate } from './evaluate.ts'
import { isCalcMention, renderCalc, withCalcContext } from './mention.ts'
import { calcDomain } from './storage.ts'
import type { CalcState } from './storage.ts'
import type { CalcActor, CalcSnapshot } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Calculator state placed after a user message that mentions `@calc`. */
    'calc': { readonly kind: 'calc' } & ContextFormed
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The calculator app: expression, value, and history. */
    calc: CalcService
  }
}

/** Plugin configuration. */
export interface Config {
  /** Evaluated expressions kept in the history; 0 keeps none. */
  historyLimit: number
  /** Longest expression accepted, in characters. */
  maxExpressionLength: number
  /** Significant digits a result is rounded to. */
  precision: number
}

/**
 * The calculator's Host side. Changes run one at a time: each is computed from the last stored state,
 * written durably, and only then shown to `snapshot`, `watch`, and the `@calc` mention.
 */
export class CalcService extends TypertRemoteService {
  static inject = ['storageDomain']

  static Config: z<Config> = z.object({
    historyLimit: z.number().step(1).min(0).max(500).default(20),
    maxExpressionLength: z.number().step(1).min(10).max(10_000).default(200),
    precision: z.number().step(1).min(1).max(17).default(12),
  })

  private readonly ready: Promise<Domain<typeof calcDomain>>
  /** State as last stored; absent until the first change of this run. */
  private current: CalcState | undefined
  /** Settles after the latest queued change, whether it was stored or failed. */
  private writes: Promise<void> = Promise.resolve()
  private stopped = false
  private readonly watchers = new Set<() => void>()

  /**
   * @param ctx - Host context with the storage domain facility.
   * @param config - validated settings.
   */
  constructor(ctx: Context, protected readonly config: Config) {
    super(ctx, 'calc')
    this.ready = ctx.storageDomain.open(calcDomain)
    ctx.effect(() => async () => {
      this.stopped = true
      this.changed()
      // A domain that failed to open has nothing to close; its failure already failed the plugin start.
      /* v8 ignore next */
      const domain = await this.ready.catch(() => undefined)
      await domain?.close()
    }, 'calc: storage')

    ctx.on('agent/pre-step', async (_input, next): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject' || !decision.messages.some(isCalcMention)) return decision
      return { ...decision, messages: await this.withMentionContext(decision.messages) }
    })
  }

  // --- Remote ------------------------------------------------------------------

  /**
   * Read the calculator.
   * @returns expression, value or error, and history.
   */
  @Remote
  async snapshot(): Promise<CalcSnapshot> {
    const state = await this.state()
    return {
      ...evaluate(state.expression, this.config.precision),
      ...state.updatedAt === undefined ? {} : { updatedAt: state.updatedAt },
      ...state.updatedBy === undefined ? {} : { updatedBy: state.updatedBy },
      history: state.history,
      revision: state.revision,
    }
  }

  /**
   * Follow the calculator.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns the current snapshot, then one after each change.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<CalcSnapshot> {
    let dirty = true
    let wake: (() => void) | undefined
    const changed = (): void => { dirty = true; wake?.() }
    this.watchers.add(changed)
    signal.addEventListener('abort', changed, { once: true })
    try {
      while (!signal.aborted && !this.stopped) {
        if (dirty) {
          dirty = false
          yield await this.snapshot()
          continue
        }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    } finally {
      signal.removeEventListener('abort', changed)
      this.watchers.delete(changed)
    }
  }

  /**
   * Replace the expression for the user.
   * @param expression - the new expression; empty clears it.
   * @param commit - also record it in the history when it has a value (the page's `=`).
   * @returns the calculator after the change.
   * @throws {RemoteError} `calc/refused` with `invalid-input` when the expression is too long.
   */
  @Remote
  async setExpression(expression: string, commit: boolean): Promise<CalcSnapshot> {
    return remote(() => this.set(expression, 'user', commit))
  }

  /**
   * Forget every history entry for the user.
   * @returns the calculator after the change.
   * @throws {RemoteError} `calc/refused` with `unavailable` while the service stops.
   */
  @Remote
  async clearHistory(): Promise<CalcSnapshot> {
    return remote(async () => {
      await this.commit(state => ({ ...state, history: [] }))
      return this.snapshot()
    })
  }

  // --- native ------------------------------------------------------------------

  /**
   * Replace the expression.
   * @param expression - the new expression; empty clears it.
   * @param actor - who changes it.
   * @param commit - also record it in the history when it has a value.
   * @returns the calculator after the change.
   * @throws {CalcError} `invalid-input` when the expression is longer than `maxExpressionLength`;
   * `unavailable` while the service stops.
   */
  async set(expression: string, actor: CalcActor, commit: boolean): Promise<CalcSnapshot> {
    if (expression.length > this.config.maxExpressionLength) {
      throw new CalcError('invalid-input', `The expression is longer than ${this.config.maxExpressionLength} characters.`)
    }
    const at = new Date().toISOString()
    const { result } = evaluate(expression, this.config.precision)
    await this.commit((state) => {
      let history = state.history
      if (commit && result !== undefined && this.config.historyLimit > 0 && history[0]?.expression !== expression) {
        history = [{ expression, result, at }, ...history].slice(0, this.config.historyLimit)
      }
      return { expression, updatedAt: at, updatedBy: actor, history }
    })
    return this.snapshot()
  }

  // --- internals ---------------------------------------------------------------

  private async state(): Promise<CalcState> {
    const domain = await this.ready
    return this.current ?? domain.global.get()
  }

  /**
   * Queue `change` after every earlier one, store its result with the next revision, then publish it.
   * A failed write leaves the shown state unchanged.
   */
  private async commit(change: (state: CalcState) => Omit<CalcState, 'revision'>): Promise<void> {
    if (this.stopped) throw new CalcError('unavailable', 'The calculator is stopping; try again after it restarts.')
    const run = this.writes.then(async () => {
      const domain = await this.ready
      const previous = this.current ?? domain.global.get()
      const next: CalcState = { ...change(previous), revision: previous.revision + 1 }
      await domain.global.set(next)
      this.current = next
      this.changed()
    })
    // The caller of this change receives its failure; later changes still run.
    /* v8 ignore next */
    this.writes = run.catch(() => undefined)
    await run
  }

  /** Put the calculator snapshot right after each user message that mentions `@calc`. */
  private async withMentionContext(messages: readonly UserMessage[]): Promise<UserMessage[]> {
    const text = renderCalc(await this.snapshot(), this.config.maxExpressionLength)
    const context = createUserMessage({
      source: { kind: 'calc', form: 'snapshot', sections: [{ name: 'calc', text }] },
      content: [{ type: 'text', text }],
    })
    return withCalcContext(messages, context)
  }

  private changed(): void {
    for (const wake of this.watchers) wake()
  }
}

export default CalcService

/** Run a native method for a Remote caller, carrying its refusal code across the transport. */
async function remote<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error: unknown) {
    /* v8 ignore next -- storage failures cross the transport unchanged. */
    if (!(error instanceof CalcError)) throw error
    throw new RemoteError('calc/refused', error.message, { code: error.code })
  }
}
