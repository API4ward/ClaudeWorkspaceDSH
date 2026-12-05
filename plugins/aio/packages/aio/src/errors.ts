/** The All-in-one service's refusal error. */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { AioErrorCode } from './types.ts'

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
