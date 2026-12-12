/**
 * Header rules for forwarding browser traffic between machines. Credentials of
 * one hop never reach the next: incoming `Cookie` and `Authorization` are
 * dropped, and `Set-Cookie` from the far side is dropped.
 */
import http from 'node:http'
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import type { Duplex } from 'node:stream'

/** Request headers that belong to one hop or carry that hop's identity. */
const DROPPED_REQUEST = new Set([
  'host', 'cookie', 'authorization', 'proxy-authorization', 'origin', 'referer',
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
  'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip',
  'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-user',
])

/** Response headers that belong to one hop or would plant a credential in the browser. */
const DROPPED_RESPONSE = new Set([
  'set-cookie', 'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
])

/** Plain header map that crosses the encrypted channel. */
export type WireHeaders = Record<string, string | string[]>

/**
 * Copy request headers that may cross to the next hop.
 * @param headers - incoming headers.
 * @param keepUpgrade - keep `Connection`/`Upgrade` for a WebSocket handshake.
 * @returns the forwarded subset.
 */
export function forwardRequestHeaders(headers: IncomingHttpHeaders | WireHeaders, keepUpgrade: boolean): WireHeaders {
  const out: WireHeaders = {}
  for (const [rawName, value] of Object.entries(headers)) {
    const name = rawName.toLowerCase()
    if (value === undefined || name.startsWith(':')) continue
    if (DROPPED_REQUEST.has(name) && !(keepUpgrade && (name === 'connection' || name === 'upgrade'))) continue
    out[name] = value
  }
  return out
}

/**
 * Copy response headers that may reach the browser.
 * @param headers - upstream response headers.
 * @returns the forwarded subset.
 */
export function forwardResponseHeaders(headers: IncomingHttpHeaders | WireHeaders): WireHeaders {
  const out: WireHeaders = {}
  for (const [rawName, value] of Object.entries(headers)) {
    const name = rawName.toLowerCase()
    if (value === undefined || DROPPED_RESPONSE.has(name)) continue
    out[name] = value
  }
  return out
}

/**
 * Write a minimal HTTP response on a socket that has not been upgraded.
 * @param socket - the client socket.
 * @param status - HTTP status.
 * @param text - status text.
 */
export function refuseUpgrade(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/**
 * Raw HTTP/1.1 response head for an accepted upgrade.
 * @param status - status code (101).
 * @param headers - response headers, already filtered.
 * @returns the head text including the blank line.
 */
export function upgradeHead(status: number, headers: WireHeaders): string {
  let lines = `HTTP/1.1 ${status} Switching Protocols\r\n`
  for (const [name, value] of Object.entries(headers)) {
    for (const item of Array.isArray(value) ? value : [value]) lines += `${name}: ${item}\r\n`
  }
  return `${lines}\r\n`
}

/**
 * Send one request to this machine's own web interface. A TLS listener on the
 * loopback interface is trusted without CA verification: nothing leaves the machine.
 * @param origin - loopback origin, such as `http://127.0.0.1:3000`.
 * @param method - HTTP method.
 * @param path - path and query.
 * @param headers - headers to send.
 * @returns the pending request.
 */
export function localRequest(origin: string, method: string, path: string, headers: OutgoingHttpHeaders): http.ClientRequest {
  const url = new URL(origin)
  const options: https.RequestOptions = {
    hostname: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port === '' ? undefined : Number(url.port),
    path,
    method,
    headers,
    agent: false,
  }
  if (url.protocol === 'https:') return https.request({ ...options, rejectUnauthorized: false })
  return http.request(options)
}
