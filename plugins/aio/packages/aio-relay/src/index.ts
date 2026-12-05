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
/** Interval of liveness pings; a client that misses one is dropped. */
const PING_INTERVAL_MS = 30_000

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
  /** Whether each client answered the last ping. */
  private readonly alive = new WeakMap<WebSocket, boolean>()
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
    this.pinger = setInterval(() => { this.ping() }, PING_INTERVAL_MS)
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
    this.sockets.handleUpgrade(request, socket, head, (client) => { this.accept(address, client, source) })
  }

  private accept(address: string, client: WebSocket, source: string): void {
    if (this.clients.has(address)) {
      client.close(4009, 'address in use')
      return
    }
    this.clients.set(address, client)
    this.alive.set(client, true)
    client.on('pong', () => { this.alive.set(client, true) })
    this.log('info', `relay: ${address} connected${isLoopbackHost(source) ? ' (local)' : ''}; ${this.clients.size} online`)
    client.on('message', (data: Buffer, isBinary: boolean) => {
      if (!isBinary) return
      this.forward(address, client, Buffer.isBuffer(data) ? data : Buffer.from(data))
    })
    client.on('close', () => {
      if (this.clients.get(address) === client) this.clients.delete(address)
      this.log('info', `relay: ${address} disconnected; ${this.clients.size} online`)
    })
    client.on('error', () => { client.terminate() })
  }

  private forward(from: string, sender: WebSocket, data: Buffer): void {
    const frame = decodeFrame(data)
    if (frame?.type !== FrameType.data) return
    const target = this.clients.get(frame.address)
    if (target === undefined || target.readyState !== target.OPEN) {
      sender.send(encodeFrame(FrameType.gone, frame.address))
      return
    }
    target.send(encodeFrame(FrameType.data, from, frame.payload))
    this.frames += 1
    this.bytes += frame.payload.length
    if (target.bufferedAmount > HIGH_WATER_BYTES) this.hold(sender, target)
  }

  /** Pause a sender until the receiver it floods has drained. */
  private hold(sender: WebSocket, target: WebSocket): void {
    sender.pause()
    const check = setInterval(() => {
      if (target.readyState !== target.OPEN || target.bufferedAmount < LOW_WATER_BYTES) {
        clearInterval(check)
        if (sender.readyState === sender.OPEN) sender.resume()
      }
    }, 20)
    check.unref()
  }

  private ping(): void {
    for (const client of this.clients.values()) {
      if (this.alive.get(client) === false) {
        client.terminate()
        continue
      }
      this.alive.set(client, false)
      client.ping()
    }
  }
}
