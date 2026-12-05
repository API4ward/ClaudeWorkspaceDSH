/** Types shared by the All-in-one Host service, its tools, and its page. */

/** Stable refusal classes of the All-in-one service. */
export type AioErrorCode = 'invalid-input' | 'unavailable'

/** What the page and the tools read. TODO: replace with the real state. */
export interface AioSnapshot {
  /** ISO time of the last change; absent before the first one. */
  readonly updatedAt?: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A All-in-one request the service refused. */
    'aio/refused': { readonly code: AioErrorCode }
  }
}
