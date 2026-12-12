/**
 * All-in-one relay. DSH machines connect out to it over WebSocket, each under
 * one address, and the relay forwards opaque frames between addresses. The
 * frames are end-to-end encrypted by the machines; the relay only checks its
 * own access key, keeps no state beyond the live connections, and never parses
 * a payload. It runs standalone (`dsh-aio-relay`) or inside the All-in-one plugin.
 * @module @deepseek-ai/dsh-aio-relay
 */
import { randomBytes } from 'node:crypto'
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import type WebSocket from 'ws'
import { ADDRESS_HEADER, FrameType, MAX_FRAME_BYTES, RELAY_PATH, decodeFrame, encodeFrame, isRelayAddress } from './frames.ts'
import { FailureLimiter, isLoopbackHost, isWildcardHost, listenProblem, secretsEqual } from './net.ts'

export * from './frames.ts'
export * from './net.ts'

/** Bytes queued towards a slow client before its senders are paused. */
const HIGH_WATER_BYTES = 8 * 1024 * 1024
/** Queue size at which paused senders resume. */
const LOW_WATER_BYTES = 1024 * 1024
/** Default interval of liveness checks. */
const PING_INTERVAL_MS = 30_000
/**
 * Checks in a row a client may stay silent before it is dropped. A ping waits behind the data
 * already queued towards that client, so on a slow link (a Tailscale DERP relay, a mobile hotspot)
 * the answer to one ping can take longer than an interval; only a client that neither answers,
 * sends, nor takes data for this many intervals is gone.
 */
const MISSED_CHECKS = 2

/** One relay event worth logging; never contains a key or a payload. */
export type RelayLog = (level: 'info' | 'warn', message: string) => void

/** Relay settings. */
export interface RelayServerOptions {
  /** IP address to listen on. */
  readonly host: string
  /** Port; 0 picks a free one. */
  readonly port: number
  /** Access key every client must present. */
  readonly key: string
  /** PEM certificate and key; with them the relay serves wss. */
  readonly tls?: { readonly cert: string | Buffer; readonly key: string | Buffer }
  /** Allow plain ws on a non-loopback address. */
  readonly allowInsecure: boolean
  /** Allow listening on every interface (standalone deployments). */
  readonly allowWildcard: boolean
  /** Event sink; silent when omitted. */
  readonly log?: RelayLog
  /** Interval of liveness checks in milliseconds (default 30 s); tests shorten it. */
  readonly pingIntervalMs?: number
}

/** Counters of a running relay. */
export interface RelayStats {
  readonly clients: number
  readonly forwardedFrames: number
  readonly forwardedBytes: number
}

/**
 * Generate a relay access key.
 * @returns 32 random bytes as base64url, prefixed `aiorelay_`.
 */
export function createRelayKey(): string {
  return `aiorelay_${randomBytes(32).toString('base64url')}`
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

function bearer(request: IncomingMessage): string | undefined {
  const match = /^Bearer (\S+)$/i.exec((request.headers.authorization ?? '').trim())
  return match?.[1]
}

/** A running relay. */
export class RelayServer {
  private readonly server: http.Server | https.Server
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES + 256 })
  private readonly clients = new Map<string, WebSocket>()
  /** Liveness of each client since the last check. */
  private readonly liveness = new WeakMap<WebSocket, Liveness>()
  /** Senders paused until a slow receiver drains; their pongs wait unread, so they are not checked. */
  private readonly held = new WeakSet<WebSocket>()
  private readonly limiter = new FailureLimiter(10, 60_000)
  private readonly log: RelayLog
  private pinger: NodeJS.Timeout | undefined
  private frames = 0
  private bytes = 0

  /**
   * @param options - listen address, access key, TLS, and opt-ins.
   * @throws Error when the listen settings break the relay's transport rules.
   */
  constructor(private readonly options: RelayServerOptions) {
    const problem = listenProblem({
      host: options.host,
      tls: options.tls !== undefined,
      allowInsecure: options.allowInsecure,
      allowWildcard: options.allowWildcard,
    })
    if (problem !== undefined) throw new Error(`aio-relay: ${problem}`)
    if (options.key.length < 16) throw new Error('aio-relay: the access key must have at least 16 characters')
    this.log = options.log ?? (() => undefined)
    const handler = (request: IncomingMessage, response: http.ServerResponse): void => {
      if (request.url === `${RELAY_PATH}/health`) {
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('ok')
        return
      }
      response.writeHead(404)
      response.end()
    }
    this.server = options.tls === undefined
      ? http.createServer(handler)
      : https.createServer({ cert: options.tls.cert, key: options.tls.key }, handler)
    this.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => { this.upgrade(request, socket, head) })
  }

  /** Whether the relay serves wss. */
  get secure(): boolean {
    return this.options.tls !== undefined
  }

  /**
   * Start listening.
   * @returns the WebSocket URL clients on this machine can use.
   */
  async listen(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.options.port, this.options.host.replace(/^\[|\]$/g, ''), () => {
        this.server.off('error', reject)
        resolve()
      })
    })
    this.pinger = setInterval(() => { this.ping() }, this.options.pingIntervalMs ?? PING_INTERVAL_MS)
    this.pinger.unref()
    const url = this.url
    this.log('info', `relay listening on ${url}`)
    return url
  }

  /** The bound port. */
  get port(): number {
    return (this.server.address() as AddressInfo | null)?.port ?? 0
  }

  /** The WebSocket URL of this relay on its listen address. */
  get url(): string {
    const host = this.options.host.replace(/^\[|\]$/g, '')
    const shown = isWildcardHost(host) ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host
    return `${this.secure ? 'wss' : 'ws'}://${shown}:${this.port}${RELAY_PATH}`
  }

  /** Current counters. */
  get stats(): RelayStats {
    return { clients: this.clients.size, forwardedFrames: this.frames, forwardedBytes: this.bytes }
  }

  /** Stop listening and drop every client. */
  async close(): Promise<void> {
    if (this.pinger !== undefined) clearInterval(this.pinger)
    for (const socket of this.clients.values()) socket.terminate()
    this.clients.clear()
    this.sockets.close()
    await new Promise<void>((resolve) => {
      this.server.close(() => { resolve() })
      this.server.closeAllConnections()
    })
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const source = request.socket.remoteAddress ?? 'unknown'
    const path = (request.url ?? '').split('?')[0]
    if (path !== RELAY_PATH) {
      refuse(socket, 404, 'Not Found')
      return
    }
    if (this.limiter.blocked(source)) {
      refuse(socket, 429, 'Too Many Requests')
      return
    }
    const key = bearer(request)
    if (key === undefined || !secretsEqual(key, this.options.key)) {
      if (this.limiter.fail(source)) this.log('warn', `relay: too many failed connection attempts from ${source}; refusing it for a minute`)
      refuse(socket, 401, 'Unauthorized')
      return
    }
    const address = request.headers[ADDRESS_HEADER]
    if (typeof address !== 'string' || !isRelayAddress(address)) {
      refuse(socket, 400, 'Bad Request')
      return
    }
    if (this.clients.has(address)) {
      refuse(socket, 409, 'Conflict')
      return
    }
    this.sockets.handleUpgrade(request, socket, head, (client) => { this.accept(address, client, source, socket) })
  }

  private accept(address: string, client: WebSocket, source: string, stream: Duplex): void {
    if (this.clients.has(address)) {
      client.close(4009, 'address in use')
      return
    }
    this.clients.set(address, client)
    const liveness: Liveness = { stream, heard: true, missed: 0, sent: 0, drained: 0, unwritten: undefined, since: Date.now(), dropped: undefined }
    this.liveness.set(client, liveness)
    client.on('pong', () => { liveness.heard = true })
    this.log('info', `relay: ${address} connected${isLoopbackHost(source) ? ' (local)' : ''}; ${this.clients.size} online`)
    client.on('message', (data: Buffer, isBinary: boolean) => {
      liveness.heard = true
      if (!isBinary) return
      this.forward(address, client, Buffer.isBuffer(data) ? data : Buffer.from(data))
    })
    client.on('close', (code: number) => {
      if (this.clients.get(address) === client) this.clients.delete(address)
      const seconds = Math.round((Date.now() - liveness.since) / 1000)
      const why = liveness.dropped ?? `closed by the client (code ${code})`
      this.log('info', `relay: ${address} disconnected after ${seconds} s, ${why}; ${this.clients.size} online`)
    })
    client.on('error', () => { client.terminate() })
  }

  private forward(from: string, sender: WebSocket, data: Buffer): void {
    const frame = decodeFrame(data)
    if (frame?.type !== FrameType.data) return
    const target = this.clients.get(frame.address)
    if (target === undefined || target.readyState !== target.OPEN) {
      this.deliver(sender, encodeFrame(FrameType.gone, frame.address))
      return
    }
    this.deliver(target, encodeFrame(FrameType.data, from, frame.payload))
    this.frames += 1
    this.bytes += frame.payload.length
    if (target.bufferedAmount > HIGH_WATER_BYTES) this.hold(sender, target)
  }

  /** Send a frame to a client, counting the bytes queued towards it. */
  private deliver(client: WebSocket, frame: Buffer): void {
    const liveness = this.liveness.get(client)
    if (liveness !== undefined) liveness.sent += frame.length + wsHeaderBytes(frame.length)
    client.send(frame)
  }

  /** Pause a sender until the receiver it floods has drained. */
  private hold(sender: WebSocket, target: WebSocket): void {
    if (this.held.has(sender)) return
    this.held.add(sender)
    sender.pause()
    const check = setInterval(() => {
      if (target.readyState !== target.OPEN || target.bufferedAmount < LOW_WATER_BYTES) {
        clearInterval(check)
        this.held.delete(sender)
        if (sender.readyState === sender.OPEN) sender.resume()
      }
    }, 20)
    check.unref()
  }

  /**
   * One liveness check. A client is alive when it answered a ping or sent anything since the last check,
   * when the data queued towards it moved on (it is taking data, only slowly; the ping waits behind that
   * data), or while it is paused for a slow receiver. It is dropped after {@link MISSED_CHECKS} checks in a
   * row without any of these.
   */
  private ping(): void {
    const interval = this.options.pingIntervalMs ?? PING_INTERVAL_MS
    for (const client of this.clients.values()) {
      const liveness = this.liveness.get(client)
      if (liveness === undefined) continue
      const queued = client.bufferedAmount
      // Node completes queued writes in large batches, so on a slow link `bufferedAmount` can stand still
      // for a while; the bytes the socket has not yet handed to the kernel shrink as the peer acknowledges.
      const drained = liveness.sent - queued
      const unwritten = unwrittenBytes(liveness.stream)
      const moving = drained > liveness.drained
        || (unwritten !== undefined && liveness.unwritten !== undefined && unwritten < liveness.unwritten)
      const alive = liveness.heard || moving || this.held.has(client)
      liveness.missed = alive ? 0 : liveness.missed + 1
      liveness.drained = Math.max(liveness.drained, drained)
      liveness.unwritten = unwritten
      if (liveness.missed >= MISSED_CHECKS) {
        const silent = Number(((interval * liveness.missed) / 1000).toFixed(1))
        liveness.dropped = `no answer to pings for ${silent} s${queued > 0 ? ` with ${Math.round(queued / 1024)} KiB still queued to it` : ''}`
        client.terminate()
        continue
      }
      liveness.heard = false
      client.ping()
    }
  }
}

/** What the relay heard from one client between two liveness checks. */
interface Liveness {
  /** The client's network stream. */
  readonly stream: Duplex
  /** A pong or a message arrived since the last check. */
  heard: boolean
  /** Checks in a row without a sign of life. */
  missed: number
  /** Bytes of frames (with their WebSocket headers) handed to the client's socket so far. */
  sent: number
  /** Most bytes seen to have left its queue (`sent` minus the queue) at a check; pings are not counted. */
  drained: number
  /** Bytes of the current write the socket had not yet handed to the kernel at the last check. */
  unwritten: number | undefined
  /** When the client connected (ms since epoch). */
  readonly since: number
  /** Why the relay dropped it, once it did. */
  dropped: string | undefined
}

/**
 * Size of the header of an unmasked WebSocket frame, as the relay sends them.
 * @param payload - payload length in bytes.
 * @returns header length in bytes.
 */
function wsHeaderBytes(payload: number): number {
  return payload < 126 ? 2 : payload < 65_536 ? 4 : 10
}

/**
 * Bytes of the write in progress on a socket that the kernel has not taken yet (libuv's write queue,
 * which Node also reads for `socket.bufferSize`).
 * @param stream - the client's network stream.
 * @returns the byte count, or undefined where the stream does not expose it.
 */
function unwrittenBytes(stream: Duplex): number | undefined {
  const size = (stream as Duplex & { _handle?: { writeQueueSize?: unknown } })._handle?.writeQueueSize
  return typeof size === 'number' ? size : undefined
}
