/** The calculator service's refusal error. */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { CalcErrorCode } from './types.ts'

/** A calculator request the service refused, with a stable code. */
export class CalcError extends HarnessError {
  declare readonly code: CalcErrorCode

  /**
   * @param code - stable refusal class.
   * @param message - what failed and what the caller can do.
   * @param options - contained cause.
   */
  constructor(code: CalcErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}
