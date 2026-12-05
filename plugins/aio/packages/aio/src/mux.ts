/**
 * Streams over one encrypted channel. A message is
 * `[header length: u32][header JSON][body]`. The side that opened the channel
 * opens streams; each is an RPC call, a forwarded HTTP request, or a forwarded
 * WebSocket upgrade.
 */
import type { Readable, Writable } from 'node:stream'
import type { Channel } from './channel.ts'
import { MAX_PLAINTEXT_BYTES } from './channel.ts'
import type { WireHeaders } from './proxy.ts'

/** Bytes of body carried by one data message. */
const CHUNK_BYTES = 256 * 1024

/** What a stream carries. */
export type StreamOpen =
  | { readonly kind: 'rpc'; readonly method: string; readonly params: unknown }
  | { readonly kind: 'http' | 'upgrade'; readonly method: string; readonly path: string; readonly headers: WireHeaders }

/** A failure the far side reports for an RPC call. */
export interface RpcFailure {
  readonly code: string
  readonly message: string
}

type Header =
  | ({ readonly t: 'open'; readonly s: number } & StreamOpen)
  | { readonly t: 'result'; readonly s: number; readonly ok: true; readonly value: unknown }
  | { readonly t: 'result'; readonly s: number; readonly ok: false; readonly error: RpcFailure }
  | { readonly t: 'head'; readonly s: number; readonly status: number; readonly headers: WireHeaders }
  | { readonly t: 'data'; readonly s: number }
  | { readonly t: 'end'; readonly s: number }
  | { readonly t: 'reset'; readonly s: number; readonly message: string }

function encode(header: Header, body?: Uint8Array): Buffer {
  const json = Buffer.from(JSON.stringify(header), 'utf8')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(json.length)
  return Buffer.concat(body === undefined ? [length, json] : [length, json, body])
}

function decode(message: Buffer): { header: Header; body: Buffer } | undefined {
  if (message.length < 4) return undefined
  const length = message.readUInt32BE(0)
  if (message.length < 4 + length) return undefined
  try {
    const header = JSON.parse(message.subarray(4, 4 + length).toString('utf8')) as Header
    if (typeof header.s !== 'number' || typeof header.t !== 'string') return undefined
    return { header, body: message.subarray(4 + length) }
  } catch {
    return undefined
  }
}

/** Receives the events of one stream. */
export interface StreamEvents {
  head?: (status: number, headers: WireHeaders) => void
  data?: (chunk: Buffer) => void
  end?: () => void
  reset?: (message: string) => void
}

/** One stream, from either side. */
export class MuxStream {
  /** Event receivers; set them before the first event can arrive. */
  readonly on: StreamEvents = {}
  private finished = false
  private ended = false
  private remoteEnded = false
  /** Body bytes that arrived before a receiver was attached. */
  private readonly early: Buffer[] = []

  /**
   * @param id - stream number.
   * @param mux - owning multiplexer.
   */
  constructor(readonly id: number, readonly mux: Mux) {}

  /**
   * Send the response head (responder side).
   * @param status - HTTP status.
   * @param headers - response headers.
   */
  head(status: number, headers: WireHeaders): void {
    this.mux.post({ t: 'head', s: this.id, status, headers })
  }

  /**
   * Send body bytes, split into channel-sized chunks.
   * @param chunk - bytes.
   */
  write(chunk: Uint8Array): void {
    if (this.ended) return
    for (let offset = 0; offset < chunk.length; offset += CHUNK_BYTES) {
      this.mux.post({ t: 'data', s: this.id }, chunk.subarray(offset, offset + CHUNK_BYTES))
    }
  }

  /** Half-close: no more bytes from this side. */
  end(): void {
    if (this.ended) return
    this.ended = true
    this.mux.post({ t: 'end', s: this.id })
    if (this.remoteEnded) this.finish()
  }

  /** @internal The other side ended its body. */
  remoteEnd(): void {
    this.remoteEnded = true
    if (this.on.data !== undefined || this.early.length === 0) this.on.end?.()
    if (this.ended) this.finish()
  }

  /**
   * @internal Body bytes from the other side; kept until a receiver is attached.
   * @param chunk - bytes.
   */
  deliver(chunk: Buffer): void {
    if (this.on.data === undefined) this.early.push(Buffer.from(chunk))
    else this.on.data(chunk)
  }

  /**
   * Abort the stream on both sides.
   * @param message - reason shown to the other side.
   */
  reset(message: string): void {
    if (this.finished) return
    this.finish()
    this.mux.post({ t: 'reset', s: this.id, message })
  }

  /** Whether more may be written right now without flooding the relay. */
  get congested(): boolean {
    return this.mux.congested()
  }

  /**
   * Wait until more may be written.
   * @returns resolution once the relay queue drained.
   */
  drained(): Promise<void> {
    return this.mux.drained()
  }

  /** @internal Forget the stream. */
  finish(): void {
    this.finished = true
    this.mux.forget(this.id)
  }

  /**
   * Pipe a Node readable into this stream with backpressure, then end it.
   * @param source - readable to drain.
   */
  pipeFrom(source: Readable): void {
    source.on('data', (chunk: Buffer) => {
      this.write(chunk)
      if (this.congested) {
        source.pause()
        void this.drained().then(() => source.resume())
      }
    })
    source.on('end', () => { this.end() })
    source.on('error', (error) => { this.reset(error.message) })
  }

  /**
   * Deliver this stream's body into a Node writable.
   * @param target - writable to fill.
   * @param onEnd - runs after the far side ended the body.
   */
  pipeTo(target: Writable, onEnd: () => void = () => { target.end() }): void {
    this.on.data = (chunk) => { target.write(chunk) }
    this.on.end = onEnd
    for (const chunk of this.early.splice(0)) target.write(chunk)
    if (this.remoteEnded) onEnd()
  }
}

/** Serves streams the other side opens. */
export type StreamHandler = (open: StreamOpen, stream: MuxStream) => void

/** Answers an RPC call; a thrown `{ code, message }` travels back as the failure. */
export type RpcHandler = (method: string, params: unknown) => Promise<unknown>

/** Streams over one channel. */
export class Mux {
  private readonly streams = new Map<number, MuxStream>()
  private readonly results = new Map<number, { resolve: (value: unknown) => void; reject: (failure: RpcFailure) => void }>()
  private nextId = 1
  /** Why the channel ended, once it has. */
  private endedWith: string | undefined

  /**
   * @param channel - the encrypted channel.
   * @param congestion - relay queue check and drain wait.
   * @param congestion.congested - whether the relay queue is full.
   * @param congestion.drained - waits until it drains.
   * @param serve - handler for streams the other side opens; absent on the opening side.
   */
  constructor(
    readonly channel: Channel,
    private readonly congestion: { congested: () => boolean; drained: () => Promise<void> },
    private readonly serve?: StreamHandler,
  ) {
    channel.onMessage = (message) => { this.receive(message) }
    const previous = channel.onEnd
    channel.onEnd = (end) => {
      this.endedWith = end
      for (const stream of [...this.streams.values()]) {
        stream.finish()
        stream.on.reset?.(`the connection to the other machine ended (${end})`)
      }
      previous(end)
    }
  }

  /** Whether the channel is still open. */
  get open(): boolean {
    return this.channel.open
  }

  /**
   * Open a stream.
   * @param open - what it carries.
   * @returns the stream; set its event receivers right away.
   */
  openStream(open: StreamOpen): MuxStream {
    const id = this.nextId
    this.nextId += 2
    const stream = new MuxStream(id, this)
    this.streams.set(id, stream)
    this.post({ t: 'open', s: id, ...open })
    return stream
  }

  /**
   * Call a method on the other side.
   * @param method - method name.
   * @param params - JSON parameters.
   * @param timeoutMs - time limit.
   * @param signal - cancellation.
   * @returns the method's value.
   * @throws RpcFailure-shaped `{ code, message }` objects wrapped in {@link RpcError}.
   */
  call(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.channel.open) {
        reject(new RpcError('unreachable', 'the connection to the other machine is closed'))
        return
      }
      const stream = this.openStream({ kind: 'rpc', method, params })
      const timer = setTimeout(() => {
        stream.reset('timed out')
        reject(new RpcError('timeout', `the other machine did not answer within ${Math.round(timeoutMs / 1000)} s`))
      }, timeoutMs)
      const abort = (): void => {
        clearTimeout(timer)
        stream.reset('cancelled')
        reject(signal?.reason instanceof Error ? signal.reason : new Error('cancelled'))
      }
      signal?.addEventListener('abort', abort, { once: true })
      const settle = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      this.results.set(stream.id, {
        resolve: (value) => { settle(); resolve(value) },
        reject: (failure) => { settle(); reject(new RpcError(failure.code, failure.message)) },
      })
      stream.on.reset = (message) => {
        settle()
        reject(new RpcError(this.endedWith === 'stale' ? 'stale' : 'unreachable', message))
      }
    })
  }

  /** @internal Send one message. */
  post(header: Header, body?: Uint8Array): void {
    const message = encode(header, body)
    /* v8 ignore next -- chunking keeps every message below the channel limit */
    if (message.length > MAX_PLAINTEXT_BYTES) throw new RangeError('mux message too large')
    this.channel.send(message)
  }

  /** @internal Whether the relay queue is full. */
  congested(): boolean {
    return this.congestion.congested()
  }

  /** @internal Wait for the relay queue to drain. */
  drained(): Promise<void> {
    return this.congestion.drained()
  }

  /** @internal Forget a finished stream. */
  forget(id: number): void {
    this.streams.delete(id)
    this.results.delete(id)
  }

  /** Close the channel and every stream. */
  close(): void {
    this.channel.end('closed')
  }

  /**
   * Answer RPC streams with a handler; used by the serving side's stream handler.
   * @param stream - the RPC stream.
   * @param method - method name.
   * @param params - parameters.
   * @param handler - implementation.
   */
  static answer(stream: MuxStream, method: string, params: unknown, handler: RpcHandler): void {
    handler(method, params).then(
      (value) => {
        stream.mux.post({ t: 'result', s: stream.id, ok: true, value: value ?? null })
        stream.finish()
      },
      (error: unknown) => {
        const failure = error instanceof RpcError || isFailure(error)
          ? { code: error.code, message: error.message }
          : { code: 'remote-failed', message: error instanceof Error ? error.message : String(error) }
        stream.mux.post({ t: 'result', s: stream.id, ok: false, error: failure })
        stream.finish()
      },
    )
  }

  private receive(message: Buffer): void {
    const decoded = decode(message)
    if (decoded === undefined) return
    const { header, body } = decoded
    if (header.t === 'open') {
      if (this.serve === undefined || this.streams.has(header.s)) return
      const stream = new MuxStream(header.s, this)
      this.streams.set(header.s, stream)
      const { t: _t, s: _s, ...open } = header
      this.serve(open, stream)
      return
    }
    const stream = this.streams.get(header.s)
    if (stream === undefined) return
    switch (header.t) {
      case 'result': {
        const waiter = this.results.get(header.s)
        stream.finish()
        if (header.ok) waiter?.resolve(header.value)
        else waiter?.reject(header.error)
        break
      }
      case 'head':
        stream.on.head?.(header.status, header.headers)
        break
      case 'data':
        stream.deliver(body)
        break
      case 'end':
        stream.remoteEnd()
        break
      case 'reset':
        stream.finish()
        stream.on.reset?.(header.message)
        break
    }
  }
}

function isFailure(error: unknown): error is RpcFailure {
  return typeof error === 'object' && error !== null
    && typeof (error as { code?: unknown }).code === 'string'
    && typeof (error as { message?: unknown }).message === 'string'
}

/** An RPC call the other side refused or could not answer. */
export class RpcError extends Error {
  /**
   * @param code - stable failure class.
   * @param message - what failed.
   */
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'RpcError'
  }
}
