/**
 * Browser routes on this machine that open another machine's web interface:
 * `/aio/m/<machine>/…` (HTTP) and `/aio/m/<machine>/api/remote.mux`
 * (WebSocket). Only this machine's signed-in owner browser may use them; its
 * cookie stays here, and the request travels over the encrypted channel.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Mux } from './mux.ts'
import { forwardRequestHeaders, forwardResponseHeaders, refuseUpgrade, upgradeHead } from './proxy.ts'

/** Path prefix of the routes. */
export const MACHINE_ROUTE = '/aio/m'
/** WebSocket path of the DSH web interface. */
const MUX_PATH = '/api/remote.mux'

/** Opens (or reuses) the stream multiplexer to a machine. */
export type MachineMux = (machineId: string) => Promise<Mux>

function textResponse(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

/**
 * Serve one HTTP request for another machine's web interface.
 * @param ctx - context carrying the connection service.
 * @param open - multiplexer lookup.
 * @param known - whether a machine id exists.
 * @param req - browser request.
 * @param res - response.
 */
export async function serveMachineRequest(
  ctx: Context,
  open: MachineMux,
  known: (id: string) => boolean,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const rejection = ctx.connection.requestRejection(req)
  if (rejection !== undefined) {
    textResponse(res, rejection, rejection === 401 ? 'unauthorized' : 'forbidden')
    return
  }
  const url = new URL(req.url ?? '/', 'http://local')
  const match = /^\/aio\/m\/([a-z0-9-]+)(\/.*)?$/.exec(url.pathname)
  if (match === null || !known(match[1] ?? '')) {
    textResponse(res, 404, 'All-in-one: no such machine')
    return
  }
  const id = match[1] ?? ''
  const rest = match[2]
  if (rest === undefined) {
    res.writeHead(302, { location: `${id}/${url.search}` })
    res.end()
    return
  }
  let mux: Mux
  try {
    mux = await open(id)
  } catch (error) {
    textResponse(res, 502, `All-in-one: the machine is not reachable (${error instanceof Error ? error.message : String(error)})`)
    return
  }
  const stream = mux.openStream({
    kind: 'http',
    method: req.method ?? 'GET',
    path: `${rest}${url.search}`,
    headers: forwardRequestHeaders(req.headers, false),
  })
  stream.on.head = (status, headers) => { res.writeHead(status, forwardResponseHeaders(headers)) }
  stream.pipeTo(res)
  stream.on.reset = (message) => {
    if (res.headersSent) res.destroy()
    else textResponse(res, 502, `All-in-one: ${message}`)
  }
  res.on('close', () => { if (!res.writableFinished) stream.reset('the browser closed the request') })
  stream.pipeFrom(req)
}

/**
 * Path of the WebSocket route of one machine.
 * @param machineId - machine id.
 * @returns the exact upgrade path.
 */
export function machineSocketPath(machineId: string): string {
  return `${MACHINE_ROUTE}/${machineId}${MUX_PATH}`
}

/**
 * Serve one WebSocket upgrade for another machine's web interface.
 * @param ctx - context carrying the connection service.
 * @param open - multiplexer lookup.
 * @param machineId - target machine.
 * @param req - browser upgrade request.
 * @param socket - browser socket.
 * @param head - bytes read past the handshake.
 */
export async function serveMachineUpgrade(
  ctx: Context,
  open: MachineMux,
  machineId: string,
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): Promise<void> {
  const rejection = ctx.connection.requestRejection(req)
  if (rejection !== undefined) {
    refuseUpgrade(socket, rejection, rejection === 401 ? 'Unauthorized' : 'Forbidden')
    return
  }
  let mux: Mux
  try {
    mux = await open(machineId)
  } catch {
    refuseUpgrade(socket, 502, 'Bad Gateway')
    return
  }
  const url = new URL(req.url ?? '/', 'http://local')
  const stream = mux.openStream({
    kind: 'upgrade',
    method: req.method ?? 'GET',
    path: `${MUX_PATH}${url.search}`,
    headers: forwardRequestHeaders(req.headers, true),
  })
  stream.on.head = (status, headers) => {
    if (status !== 101) {
      refuseUpgrade(socket, status, 'Refused')
      stream.reset('refused')
      return
    }
    const { 'set-cookie': _dropped, ...kept } = headers
    socket.write(upgradeHead(101, kept))
    if (head.length > 0) stream.write(head)
    stream.pipeTo(socket, () => { socket.end() })
    stream.pipeFrom(socket)
  }
  stream.on.reset = () => { socket.destroy() }
  socket.on('error', () => { stream.reset('the browser connection failed') })
  socket.on('close', () => { stream.reset('the browser closed the connection') })
}
