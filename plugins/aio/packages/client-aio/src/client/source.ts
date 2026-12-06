/** Browser copy of the Host All-in-one state and the actions that change it. */
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AioSnapshot, IssuedPairing } from '@deepseek-ai/dsh-aio/client'

/** The Host state with the state of the request that delivers it. */
export interface AioState {
  readonly status: 'loading' | 'ready' | 'failed'
  readonly snapshot?: AioSnapshot
  /** Message of the latest failed read. */
  readonly error?: string
  /** Whether a check of the machines is running. */
  readonly checking: boolean
}

/** Outcome of one action: undefined on success, else the message to show. */
export type ActionResult = string | undefined

/** Remote calls of the Host service. */
export interface AioRemote {
  snapshot: () => Promise<RemoteResult<AioSnapshot>>
  refresh: () => Promise<RemoteResult<AioSnapshot>>
  addMachine: (code: string, name: string) => Promise<RemoteResult<AioSnapshot>>
  removeMachine: (machineId: string) => Promise<RemoteResult<AioSnapshot>>
  issuePairing: (name: string) => Promise<RemoteResult<IssuedPairing>>
  revokePeer: (peerId: string) => Promise<RemoteResult<AioSnapshot>>
  setHomeRelay: (url: string, key: string) => Promise<RemoteResult<AioSnapshot>>
  relayServerKey: () => Promise<RemoteResult<string>>
}

/** Everything bound into the page. */
export interface AioInjected {
  hooks: {
    aio: ObservableSnapshot<AioState>
  }
  /** Read the state again. */
  reload: () => Promise<void>
  /** Check every machine again. */
  refresh: () => Promise<void>
  addMachine: (code: string, name: string) => Promise<ActionResult>
  removeMachine: (machineId: string) => Promise<ActionResult>
  /** Issue a pairing code; returns the code, or the failure message. */
  issuePairing: (name: string) => Promise<{ code: string } | { error: string }>
  revokePeer: (peerId: string) => Promise<ActionResult>
  setHomeRelay: (url: string, key: string) => Promise<ActionResult>
  /** Read the access key of the built-in relay; returns the key, or the failure message. */
  relayServerKey: () => Promise<{ key: string } | { error: string }>
}

/** Reads and changes the Host state for the page. */
export class AioSource {
  /** The latest state. */
  readonly state: SnapshotStore<AioState> = createSnapshotStore<AioState>({ status: 'loading', checking: false })
  private disposed = false

  /** @param remote - the Remote calls. */
  constructor(private readonly remote: AioRemote) {}

  private show(snapshot: AioSnapshot): void {
    if (this.disposed) return
    this.state.set({ ...this.state.getSnapshot(), status: 'ready', snapshot })
  }

  private async change(call: Promise<RemoteResult<AioSnapshot>>): Promise<ActionResult> {
    const result = await call
    if (!result.ok) return result.error.message
    this.show(result.value)
    return undefined
  }

  /** Actions bound into the page; `hooks` are added by the plugin entry. */
  readonly actions: Omit<AioInjected, 'hooks'> = {
    reload: async () => {
      const result = await this.remote.snapshot()
      if (this.disposed) return
      if (result.ok) this.show(result.value)
      else this.state.set({ ...this.state.getSnapshot(), status: 'failed', error: result.error.message })
    },
    refresh: async () => {
      this.state.set({ ...this.state.getSnapshot(), checking: true })
      const result = await this.remote.refresh()
      if (this.disposed) return
      this.state.set({ ...this.state.getSnapshot(), checking: false })
      if (result.ok) this.show(result.value)
    },
    addMachine: (code, name) => this.change(this.remote.addMachine(code, name)),
    removeMachine: machineId => this.change(this.remote.removeMachine(machineId)),
    issuePairing: async (name) => {
      const result = await this.remote.issuePairing(name)
      if (!result.ok) return { error: result.error.message }
      this.show(result.value.snapshot)
      return { code: result.value.code }
    },
    revokePeer: peerId => this.change(this.remote.revokePeer(peerId)),
    setHomeRelay: (url, key) => this.change(this.remote.setHomeRelay(url, key)),
    relayServerKey: async () => {
      const result = await this.remote.relayServerKey()
      return result.ok ? { key: result.value } : { error: result.error.message }
    },
  }

  /** Stop updating the store. */
  dispose(): void {
    this.disposed = true
  }
}
