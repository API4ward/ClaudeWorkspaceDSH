/**
 * Browser copy of the Host calculator: follows the `watch` stream and sends the page's changes through the Remote.
 * Changes run one at a time, each edit on the state the previous change produced, so fast key presses are never
 * lost; a frame or answer whose `revision` is older than the shown state is dropped.
 */
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc/client'

/** The Host state with the state of the stream that delivers it. */
export interface CalcState {
  /** `loading` before the first frame, `failed` while the stream is reconnecting or has ended. */
  readonly status: 'loading' | 'ready' | 'failed'
  /** The latest frame; absent before the first one. */
  readonly snapshot?: CalcSnapshot
}

/** A new expression and whether to record it in the history. */
export interface CalcEdit {
  readonly expression: string
  readonly commit: boolean
}

/** Everything bound into the page. */
export interface CalcInjected {
  hooks: {
    calc: ObservableSnapshot<CalcState>
    /** Message of the latest refused change, until the next accepted one. */
    failure: ObservableSnapshot<string | null>
  }
  /**
   * Queue one edit; `update` runs once every earlier edit has settled, on the newest state.
   * @returns whether the Host accepted it; `false` also when the page has no state yet.
   */
  edit: (update: (snapshot: CalcSnapshot) => CalcEdit) => Promise<boolean>
  /** Forget the history. */
  clearHistory: () => Promise<boolean>
}

/** One open `watch` stream: its frames and how to close it. */
export interface CalcFrames extends AsyncIterable<{ readonly value: CalcSnapshot; accept(): void }> {
  /** Close the stream. */
  dispose(): Promise<void>
}

/** Remote calls of the Host calculator. */
export interface CalcRemote {
  setExpression: (expression: string, commit: boolean) => Promise<RemoteResult<CalcSnapshot>>
  clearHistory: () => Promise<RemoteResult<CalcSnapshot>>
}

/** What the source needs from the browser runtime. */
export interface CalcSourceOptions {
  readonly remote: CalcRemote
  /** Open the reconnecting `watch` stream; `carrierFailed` runs each time the connection is lost. */
  readonly watch: (carrierFailed: () => void) => CalcFrames
  /** Record a stream failure that ends observation. */
  readonly warn: (error: unknown) => void
}

/** The page's calculator state, its failure notice, and the actions that reach the Host. */
export class CalcSource {
  /** The latest frame. */
  readonly state: SnapshotStore<CalcState> = createSnapshotStore<CalcState>({ status: 'loading' })
  /** The latest refused change. */
  readonly failure: SnapshotStore<string | null> = createSnapshotStore<string | null>(null)

  private disposed = false
  private edits: Promise<boolean> = Promise.resolve(true)
  private readonly frames: CalcFrames
  private readonly observing: Promise<void>

  /** @param options - Remote calls, the stream opener, and the warning sink. */
  constructor(private readonly options: CalcSourceOptions) {
    this.frames = options.watch(() => { this.state.set({ ...this.state.getSnapshot(), status: 'failed' }) })
    this.observing = this.observe()
  }

  /** Actions bound into the page; `hooks` are added by the plugin entry. */
  readonly actions: Omit<CalcInjected, 'hooks'> = {
    edit: (update) => {
      const shown = (): CalcSnapshot | undefined => this.state.getSnapshot().snapshot
      return this.queue(shown, async (snapshot) => {
        const change = update(snapshot)
        return this.options.remote.setExpression(change.expression, change.commit)
      })
    },
    clearHistory: () => this.queue(() => this.state.getSnapshot().snapshot, () => this.options.remote.clearHistory()),
  }

  /**
   * Stop following the Host.
   * @returns after the stream closes.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    await this.frames.dispose()
    await this.observing
  }

  /** Run `send` after every earlier change, on the state shown then; nothing is sent before the first frame. */
  private queue(
    shown: () => CalcSnapshot | undefined,
    send: (snapshot: CalcSnapshot) => Promise<RemoteResult<CalcSnapshot>>,
  ): Promise<boolean> {
    const next = this.edits.then(async () => {
      const snapshot = shown()
      if (this.disposed || snapshot === undefined) return false
      return this.settled(await send(snapshot))
    })
    this.edits = next
    return next
  }

  private settled(result: RemoteResult<CalcSnapshot>): boolean {
    if (this.disposed) return false
    if (result.ok) {
      this.failure.set(null)
      this.show(result.value, this.state.getSnapshot().status)
      return true
    }
    this.failure.set(result.error.message)
    return false
  }

  /**
   * Show `snapshot` with `status` unless the shown state has a later revision, as a frame sent before the latest
   * answer does. Only a stream frame marks the page ready; an answer keeps a lost stream's status.
   */
  private show(snapshot: CalcSnapshot, status: CalcState['status']): void {
    const shown = this.state.getSnapshot().snapshot
    if (shown !== undefined && snapshot.revision < shown.revision) return
    this.state.set({ status, snapshot })
  }

  private async observe(): Promise<void> {
    try {
      for await (const item of this.frames) {
        if (this.disposed) return
        this.show(item.value, 'ready')
        item.accept()
      }
    } catch (error) {
      if (this.disposed) return
      this.state.set({ ...this.state.getSnapshot(), status: 'failed' })
      this.options.warn(error)
    }
  }
}
