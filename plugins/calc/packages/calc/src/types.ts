/** Wire and storage vocabulary of the calculator app. */

/** Why an expression has no value. */
export type CalcEvalErrorCode = 'syntax' | 'division-by-zero' | 'not-finite'

/** An expression that has no value, with where it went wrong. */
export interface CalcEvalError {
  readonly code: CalcEvalErrorCode
  /** What is wrong, in words. */
  readonly message: string
  /** Zero-based character offset of the problem, for `syntax`. */
  readonly position?: number
}

/** An expression and what it evaluates to. */
export interface CalcEvaluation {
  /** The expression as entered; empty when the calculator is clear. */
  readonly expression: string
  /** The value, absent when the expression is empty or has an error. */
  readonly result?: number
  /** Why the expression has no value; absent when it has one or is empty. */
  readonly error?: CalcEvalError
}

/** Who changed the expression. */
export type CalcActor = 'user' | 'agent'

/** One evaluated expression kept in the history. */
export interface CalcHistoryEntry {
  readonly expression: string
  readonly result: number
  /** ISO time it was evaluated. */
  readonly at: string
}

/** Everything the calculator page shows. */
export interface CalcSnapshot extends CalcEvaluation {
  /** ISO time of the last change; absent before the first one. */
  readonly updatedAt?: string
  /** Who made the last change; absent before the first one. */
  readonly updatedBy?: CalcActor
  /** Evaluated expressions, newest first. */
  readonly history: readonly CalcHistoryEntry[]
  /** Number of stored changes, including history changes; a larger value is a newer state. */
  readonly revision: number
}

/** Stable refusal classes of the calculator service. */
export type CalcErrorCode = 'invalid-input' | 'unavailable'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A calculator request the service refused. */
    'calc/refused': { readonly code: CalcErrorCode }
  }
}
