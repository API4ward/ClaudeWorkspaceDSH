/**
 * The serving side: answers the streams a paired machine opens over an
 * authenticated channel. RPC calls run file operations in this machine's
 * workspaces or hand a task to its agent; HTTP and WebSocket streams are
 * forwarded to this machine's own web interface on the loopback interface,
 * carrying this machine's own browser cookie, which never leaves it.
 */
import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { z } from 'zod'
import { runAgentTask } from './agent-task.ts'
import { AioError } from './errors.ts'
import type { MuxStream, StreamOpen } from './mux.ts'
import { Mux } from './mux.ts'
import { listDirectory, pickWorkspace, readBytes, readTextFile, writeBytes, writeTextFile } from './ops.ts'
import { forwardRequestHeaders, forwardResponseHeaders, localRequest } from './proxy.ts'
import type { WireHeaders } from './proxy.ts'
import type { MachineHello, WorkspaceView } from './types.ts'

/** Version of the stream protocol between machines. */
export const PROTOCOL_VERSION = 1

/** What the serving side needs from the service. */
export interface ServeHost {
  readonly ctx: Context
  readonly machineName: () => string
  readonly dshVersion: string
  readonly maxTransferBytes: number
  readonly workspaces: () => readonly WorkspaceView[]
  readonly web: LocalWeb
}

const path = z.string().max(4096)
const workspace = z.string().min(1).max(4096)
const schemas = {
  hello: z.object({}).strict(),
  list: z.object({ workspace, path }).strict(),
  read: z.object({ workspace, path, offset: z.number().int().min(0), maxBytes: z.number().int().min(1).max(16 * 1024 * 1024) }).strict(),
  write: z.object({ workspace, path: path.min(1), content: z.string() }).strict(),
  readBytes: z.object({ workspace, path: path.min(1) }).strict(),
  writeBytes: z.object({ workspace, path: path.min(1), data: z.string() }).strict(),
  ask: z.object({ workspace, task: z.string().min(1).max(100_000), waitSeconds: z.number().int().min(1).max(3600) }).strict(),
}

/**
 * Answer one RPC call from a paired machine.
 * @param host - service facilities.
 * @param from - name of the calling peer.
 * @param method - method name.
 * @param params - untrusted parameters.
 * @param signal - cancellation.
 * @returns the method's value.
 */
export async function answerCall(host: ServeHost, from: string, method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
  const pick = (name: string): WorkspaceView => pickWorkspace(host.workspaces(), name)
  const parse = <S extends z.ZodType>(schema: S): z.infer<S> => {
    const parsed = schema.safeParse(params)
    if (!parsed.success) throw new AioError('invalid-input', `Malformed ${method} request.`)
    return parsed.data
  }
  switch (method) {
    case 'hello': {
      parse(schemas.hello)
      const hello: MachineHello = {
        protocol: PROTOCOL_VERSION,
        name: host.machineName(),
        dshVersion: host.dshVersion,
        workspaces: host.workspaces(),
        webAvailable: host.web.available,
      }
      return hello
    }
    case 'list': {
      const args = parse(schemas.list)
      return await listDirectory(pick(args.workspace).path, args.path)
    }
    case 'read': {
      const args = parse(schemas.read)
      return await readTextFile(pick(args.workspace).path, args.path, args.offset, args.maxBytes)
    }
    case 'write': {
      const args = parse(schemas.write)
      return await writeTextFile(pick(args.workspace).path, args.path, args.content)
    }
    case 'readBytes': {
      const args = parse(schemas.readBytes)
      return await readBytes(pick(args.workspace).path, args.path, host.maxTransferBytes)
    }
    case 'writeBytes': {
      const args = parse(schemas.writeBytes)
      const bytes = Buffer.from(args.data, 'base64')
      if (bytes.length > host.maxTransferBytes) throw new AioError('too-large', `The file has ${bytes.length} bytes; the transfer limit is ${host.maxTransferBytes}.`)
      return await writeBytes(pick(args.workspace).path, args.path, bytes)
    }
    case 'ask': {
      const args = parse(schemas.ask)
      return await runAgentTask(host.ctx, pick(args.workspace), from, args.task, args.waitSeconds, signal)
    }
    default:
      throw new AioError('invalid-input', `Unknown request "${method}".`)
  }
}

/**
 * Serve one stream a paired machine opened.
 * @param host - service facilities.
 * @param from - name of the calling peer.
 * @param open - what the stream carries.
 * @param stream - the stream.
 */
export function serveStream(host: ServeHost, from: string, open: StreamOpen, stream: MuxStream): void {
  if (open.kind === 'rpc') {
    const controller = new AbortController()
    stream.on.reset = () => { controller.abort(new Error('the other machine cancelled the request')) }
    Mux.answer(stream, open.method, open.params, (method, params) => answerCall(host, from, method, params, controller.signal))
    return
  }
  if (typeof open.path !== 'string' || !open.path.startsWith('/') || open.path.startsWith('//')) {
    stream.head(400, { 'content-type': 'text/plain; charset=utf-8' })
    stream.write(Buffer.from('All-in-one: malformed path'))
    stream.end()
    return
  }
  void host.web.forward(open, stream)
}

/** Raw response head of an accepted upgrade; keeps the WebSocket handshake headers, drops cookies. */
function upgradeHeaders(response: IncomingMessage): WireHeaders {
  const out: WireHeaders = {}
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    const name = (response.rawHeaders[index] ?? '').toLowerCase()
    if (name === 'set-cookie' || name === '') continue
    out[name] = response.rawHeaders[index + 1] ?? ''
  }
  return out
}

/**
 * This machine's own web interface, reached on its loopback listener with this
 * machine's browser cookie, obtained in-process from the connection service.
 */
export class LocalWeb {
  private cookie: Promise<string> | undefined

  /** @param ctx - Host context; the web server and connection are optional. */
  constructor(private readonly ctx: Context) {}

  /** Whether this machine runs a web interface. */
  get available(): boolean {
    return this.origin() !== undefined && this.ctx.get('connection') !== undefined
  }

  private origin(): string | undefined {
    const web = this.ctx.get('webServer')
    if (web === undefined) return undefined
    try {
      return web.getOrigin()
    } catch {
      return undefined
    }
  }

  /** Forget the cookie so the next request signs in again. */
  invalidate(): void {
    this.cookie = undefined
  }

  private signIn(origin: string): Promise<string> {
    const connection = this.ctx.get('connection')
    if (connection === undefined) return Promise.reject(new Error('no connection service'))
    const url = new URL(connection.authenticatedUrl(`${origin}/`))
    return new Promise<string>((resolve, reject) => {
      const request = localRequest(origin, 'GET', `${url.pathname}${url.search}`, { host: url.host })
      request.on('response', (response) => {
        response.resume()
        const cookies = (response.headers['set-cookie'] ?? []).map(cookie => cookie.split(';')[0]).filter(Boolean)
        if (cookies.length === 0) reject(new Error(`signing in to the local web interface answered HTTP ${response.statusCode ?? 0}`))
        else resolve(cookies.join('; '))
      })
      request.on('error', reject)
      request.end()
    })
  }

  private async session(origin: string): Promise<string> {
    this.cookie ??= this.signIn(origin)
    try {
      return await this.cookie
    } catch (error) {
      this.cookie = undefined
      throw error
    }
  }

  /**
   * Forward one HTTP request or WebSocket upgrade to the local web interface.
   * @param open - method, path, and headers from the other machine.
   * @param stream - stream carrying the body both ways.
   */
  async forward(open: Extract<StreamOpen, { kind: 'http' | 'upgrade' }>, stream: MuxStream): Promise<void> {
    const origin = this.origin()
    if (origin === undefined || this.ctx.get('connection') === undefined) {
      stream.head(503, { 'content-type': 'text/plain; charset=utf-8' })
      stream.write(Buffer.from('All-in-one: this machine does not run the DSH web interface'))
      stream.end()
      return
    }
    let cookie: string
    try {
      cookie = await this.session(origin)
    } catch (error) {
      stream.head(502, { 'content-type': 'text/plain; charset=utf-8' })
      stream.write(Buffer.from(`All-in-one: could not sign in to this machine's web interface (${error instanceof Error ? error.message : String(error)})`))
      stream.end()
      return
    }
    const upgrade = open.kind === 'upgrade'
    const headers = {
      ...forwardRequestHeaders(open.headers, upgrade),
      host: new URL(origin).host,
      cookie,
      ...open.headers.origin === undefined ? {} : { origin },
    }
    const request = localRequest(origin, open.method, open.path, headers)
    stream.on.reset = () => { request.destroy() }
    if (upgrade) {
      request.on('upgrade', (response, socket, head) => {
        stream.head(response.statusCode ?? 101, upgradeHeaders(response))
        if (head.length > 0) stream.write(head)
        stream.pipeFrom(socket)
        stream.pipeTo(socket, () => { socket.end() })
        stream.on.reset = () => { socket.destroy() }
        socket.on('error', () => { stream.reset('the local connection failed') })
      })
    }
    request.on('response', (response) => {
      const status = response.statusCode ?? 502
      if (status === 401) this.invalidate()
      stream.head(status, forwardResponseHeaders(response.headers))
      stream.pipeFrom(response)
    })
    request.on('error', (error) => { stream.reset(`the local web interface failed: ${error.message}`) })
    if (upgrade) {
      request.end()
    } else {
      stream.pipeTo(request)
    }
  }
}
