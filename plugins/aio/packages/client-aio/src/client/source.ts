/** Browser copy of the Host All-in-one state. */
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AioSnapshot } from '@deepseek-ai/dsh-aio/client'

/** The Host state with the state of the request that delivers it. */
export interface AioState {
  readonly status: 'loading' | 'ready' | 'failed'
  readonly snapshot?: AioSnapshot
  /** Message of the latest failed read. */
  readonly error?: string
}

/** Everything bound into the page. */
export interface AioInjected {
  hooks: {
    aio: ObservableSnapshot<AioState>
  }
  /** Read the Host state again. */
  reload: () => Promise<void>
}

/** Reads the Host snapshot into a store the page observes. */
export class AioSource {
  /** The latest state. */
  readonly state: SnapshotStore<AioState> = createSnapshotStore<AioState>({ status: 'loading' })
  private disposed = false

  /** @param read - the Remote call that returns the snapshot. */
  constructor(private readonly read: () => Promise<RemoteResult<AioSnapshot>>) {}

  /** Read the snapshot; a failure is kept in the state. */
  async load(): Promise<void> {
    const result = await this.read()
    if (this.disposed) return
    this.state.set(result.ok ? { status: 'ready', snapshot: result.value } : { ...this.state.getSnapshot(), status: 'failed', error: result.error.message })
  }

  /** Stop updating the store. */
  dispose(): void {
    this.disposed = true
  }
}
