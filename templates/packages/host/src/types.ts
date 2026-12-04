/** Types shared by the __TITLE_EN__ Host service, its tools, and its page. */

/** Stable refusal classes of the __TITLE_EN__ service. */
export type __PASCAL__ErrorCode = 'invalid-input' | 'unavailable'

/** What the page and the tools read. TODO: replace with the real state. */
export interface __PASCAL__Snapshot {
  /** ISO time of the last change; absent before the first one. */
  readonly updatedAt?: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A __TITLE_EN__ request the service refused. */
    '__CAMEL__/refused': { readonly code: __PASCAL__ErrorCode }
  }
}
