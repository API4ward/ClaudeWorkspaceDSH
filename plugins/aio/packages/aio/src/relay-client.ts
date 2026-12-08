/**
 * One machine's connection to one relay: registers this machine's address,
 * reconnects with backoff, and carries opaque payloads to and from other
 * addresses. It knows nothing about what the payloads mean.
 */
import WebSocket from 'ws'
import { ADDRESS_HEADER, FrameType, decodeFrame, encodeFrame } from '@deepseek-ai/dsh-aio-relay'

/** Connection state as the page shows it. */
export type RelayState =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'online' }
  | { readonly kind: 'offline'; readonly reason: string }

/** Receives what arrives from the relay. */
export interface RelayHandlers {
  /** A payload from another address. */
  data(from: string, payload: Buffer): void
  /** The relay reports an address as not connected. */
  gone(address: string): void
  /** The connection changed state. */
  state(state: RelayState): void
}

/** Bytes queued on the socket above which writers should wait. */
const HIGH_WATER_BYTES = 4 * 1024 * 1024
/**
 * Silence after which the connection is treated as dead and reopened. The relay pings every 30 s, so
 * an open connection hears something at least that often; a relay that vanished without closing the
 * TCP connection (it restarted, the network path changed, the machine slept) goes quiet instead.
 */
const SILENCE_LIMIT_MS = 100_000

/** A reconnecting relay connection. */
export class RelayConnection {
  private socket: WebSocket | undefined
  private closed = false
  private retry: NodeJS.Timeout | undefined
  private backoffMs = 500
  private current: RelayState = { kind: 'connecting' }
  private readonly drainWaiters: (() => void)[] = []
  private drainTimer: NodeJS.Timeout | undefined
  private watchdog: NodeJS.Timeout | undefined

  /**
   * @param url - relay WebSocket URL.
   * @param key - relay access key.
   * @param address - this machine's address.
   * @param handlers - receivers.
   * @param ownRelay - the relay runs in this process; its certificate is not checked.
   */
  constructor(
    readonly url: string,
    private readonly key: string,
    readonly address: string,
    private readonly handlers: RelayHandlers,
    private readonly ownRelay = false,
  ) {
    this.connect()
  }

  /** Current state. */
  get state(): RelayState {
    return this.current
  }

  /**
   * Send a payload to another address.
   * @param to - destination address.
   * @param payload - opaque bytes.
   * @returns whether the payload was handed to an open connection.
   */
  send(to: string, payload: Uint8Array): boolean {
    const socket = this.socket
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(encodeFrame(FrameType.data, to, payload))
    return true
  }

  /** Whether writers should wait before sending more. */
  get congested(): boolean {
    return (this.socket?.bufferedAmount ?? 0) > HIGH_WATER_BYTES
  }

  /**
   * Wait until the socket's queue drains below the high-water mark.
   * @returns resolution once more can be sent (or the connection is gone).
   */
  drained(): Promise<void> {
    if (!this.congested) return Promise.resolve()
    return new Promise((resolve) => {
      this.drainWaiters.push(resolve)
      this.drainTimer ??= setInterval(() => {
        if (this.congested && this.socket?.readyState === WebSocket.OPEN) return
        clearInterval(this.drainTimer)
        this.drainTimer = undefined
        for (const waiter of this.drainWaiters.splice(0)) waiter()
      }, 10)
    })
  }

  /** Close for good. */
  close(): void {
    this.closed = true
    if (this.retry !== undefined) clearTimeout(this.retry)
    if (this.drainTimer !== undefined) clearInterval(this.drainTimer)
    if (this.watchdog !== undefined) clearInterval(this.watchdog)
    for (const waiter of this.drainWaiters.splice(0)) waiter()
    this.socket?.terminate()
    this.socket = undefined
  }

  private setState(state: RelayState): void {
    this.current = state
    this.handlers.state(state)
  }

  private connect(): void {
    if (this.closed) return
    this.setState({ kind: 'connecting' })
    const socket = new WebSocket(this.url, {
      headers: { authorization: `Bearer ${this.key}`, [ADDRESS_HEADER]: this.address },
      handshakeTimeout: 15_000,
      rejectUnauthorized: !this.ownRelay,
      maxPayload: 2 * 1024 * 1024,
    })
    this.socket = socket
    let refusal: string | undefined
    let heard = Date.now()
    const alive = (): void => { heard = Date.now() }
    socket.on('ping', alive)
    socket.on('pong', alive)
    socket.on('unexpected-response', (_request, response) => {
      const status = response.statusCode ?? 0
      refusal = status === 401
        ? 'the relay refused its access key'
        : status === 409
          ? 'another connection already uses this machine\'s address on the relay'
          : status === 429
            ? 'the relay is refusing this machine after failed attempts; wait a minute'
            : `the relay answered HTTP ${status}`
      response.resume()
      socket.terminate()
    })
    socket.on('open', () => {
      this.backoffMs = 500
      alive()
      if (this.watchdog !== undefined) clearInterval(this.watchdog)
      this.watchdog = setInterval(() => {
        if (this.socket !== socket || Date.now() - heard < SILENCE_LIMIT_MS) return
        refusal = `nothing heard from the relay for ${Math.round((Date.now() - heard) / 1000)} s`
        socket.terminate()
      }, SILENCE_LIMIT_MS / 4)
      this.watchdog.unref()
      this.setState({ kind: 'online' })
    })
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      alive()
      if (!isBinary) return
      const frame = decodeFrame(Buffer.isBuffer(data) ? data : Buffer.from(data))
      if (frame === undefined) return
      if (frame.type === FrameType.gone) this.handlers.gone(frame.address)
      else this.handlers.data(frame.address, frame.payload)
    })
    socket.on('error', (error) => { refusal ??= error.message })
    socket.on('close', () => {
      if (this.socket === socket) {
        this.socket = undefined
        if (this.watchdog !== undefined) clearInterval(this.watchdog)
        this.watchdog = undefined
      }
      if (this.closed) return
      this.setState({ kind: 'offline', reason: refusal ?? 'the relay closed the connection' })
      this.retry = setTimeout(() => { this.connect() }, this.backoffMs)
      this.retry.unref()
      this.backoffMs = Math.min(this.backoffMs * 2, 30_000)
    })
  }
}
