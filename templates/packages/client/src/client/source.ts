/** Browser copy of the Host __TITLE_EN__ state. */
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { __PASCAL__Snapshot } from '__PKG_HOST__/client'

/** The Host state with the state of the request that delivers it. */
export interface __PASCAL__State {
  readonly status: 'loading' | 'ready' | 'failed'
  readonly snapshot?: __PASCAL__Snapshot
  /** Message of the latest failed read. */
  readonly error?: string
}

/** Everything bound into the page. */
export interface __PASCAL__Injected {
  hooks: {
    __CAMEL__: ObservableSnapshot<__PASCAL__State>
  }
  /** Read the Host state again. */
  reload: () => Promise<void>
}

/** Reads the Host snapshot into a store the page observes. */
export class __PASCAL__Source {
  /** The latest state. */
  readonly state: SnapshotStore<__PASCAL__State> = createSnapshotStore<__PASCAL__State>({ status: 'loading' })
  private disposed = false

  /** @param read - the Remote call that returns the snapshot. */
  constructor(private readonly read: () => Promise<RemoteResult<__PASCAL__Snapshot>>) {}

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
