/**
 * __TITLE_EN__: __DESC_EN__
 * TODO: state the plugin contract — what the page reads through the `__CAMEL__` Remote namespace,
 * which tools the model gets, and what enters the model context.
 * @module __PKG_HOST__
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { __PASCAL__ErrorCode, __PASCAL__Snapshot } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** __TITLE_EN__ Host service. */
    __CAMEL__: __PASCAL__Service
  }
}

/** Plugin configuration; every deployment-varying value lives here, never in a `DEFAULT_*` constant. */
export interface Config {
  /** TODO: replace with the real settings. */
  example: number
}

/** A __TITLE_EN__ request the service refused, with a stable code. */
export class __PASCAL__Error extends HarnessError {
  declare readonly code: __PASCAL__ErrorCode

  /**
   * @param code - stable refusal class.
   * @param message - what failed and what the caller can do.
   * @param options - contained cause.
   */
  constructor(code: __PASCAL__ErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

/** The __TITLE_EN__ Host side. */
export class __PASCAL__Service extends TypertRemoteService {
  static inject = ['storageDomain']

  static Config: z<Config> = z.object({
    example: z.number().step(1).min(1).default(1),
  })

  private current: __PASCAL__Snapshot = {}

  /**
   * @param ctx - Host context.
   * @param config - validated settings.
   */
  constructor(ctx: Context, protected readonly config: Config) {
    super(ctx, '__CAMEL__')
    ctx.inject(['tools'], (scope) => {
      // TODO: register model tools here, e.g. registerTools(scope, this) from ./tools.ts
      void scope
    })
  }

  /**
   * Read the current state.
   * @returns the snapshot the page renders.
   */
  @Remote
  snapshot(): Promise<__PASCAL__Snapshot> {
    return remote(() => Promise.resolve(this.current))
  }
}

export default __PASCAL__Service

/** Run a native method for a Remote caller, carrying its refusal code across the transport. */
async function remote<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error: unknown) {
    if (error instanceof __PASCAL__Error) throw new RemoteError('__CAMEL__/refused', error.message, { code: error.code })
    throw error
  }
}
