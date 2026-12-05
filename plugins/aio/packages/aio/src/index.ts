/**
 * All-in-one: Connect several DSH machines so one can browse and operate another's workspaces.
 * TODO: state the plugin contract — what the page reads through the `aio` Remote namespace,
 * which tools the model gets, and what enters the model context.
 * @module @deepseek-ai/dsh-aio
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { AioErrorCode, AioSnapshot } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** All-in-one Host service. */
    aio: AioService
  }
}

/** Plugin configuration; every deployment-varying value lives here, never in a `DEFAULT_*` constant. */
export interface Config {
  /** TODO: replace with the real settings. */
  example: number
}

/** A All-in-one request the service refused, with a stable code. */
export class AioError extends HarnessError {
  declare readonly code: AioErrorCode

  /**
   * @param code - stable refusal class.
   * @param message - what failed and what the caller can do.
   * @param options - contained cause.
   */
  constructor(code: AioErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

/** The All-in-one Host side. */
export class AioService extends TypertRemoteService {
  static inject = ['storageDomain']

  static Config: z<Config> = z.object({
    example: z.number().step(1).min(1).default(1),
  })

  private current: AioSnapshot = {}

  /**
   * @param ctx - Host context.
   * @param config - validated settings.
   */
  constructor(ctx: Context, protected readonly config: Config) {
    super(ctx, 'aio')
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
  snapshot(): Promise<AioSnapshot> {
    return remote(() => Promise.resolve(this.current))
  }
}

export default AioService

/** Run a native method for a Remote caller, carrying its refusal code across the transport. */
async function remote<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error: unknown) {
    if (error instanceof AioError) throw new RemoteError('aio/refused', error.message, { code: error.code })
    throw error
  }
}
