/** The relay forwards opaque frames between registered addresses and refuses everyone without its key. */
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import {
  ADDRESS_HEADER, FailureLimiter, FrameType, RelayServer, createRelayKey, decodeFrame, encodeFrame,
  isLoopbackHost, isWildcardHost, listenProblem, relayUrlProblem, secretsEqual,
} from '../src/index.ts'

const servers: RelayServer[] = []
const sockets: WebSocket[] = []
const proxies: net.Server[] = []

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate()
  for (const proxy of proxies.splice(0)) proxy.close()
  for (const server of servers.splice(0)) await server.close()
})

async function relay(key = createRelayKey(), options: { pingIntervalMs?: number; log?: (message: string) => void } = {}): Promise<{ server: RelayServer; key: string }> {
  const server = new RelayServer({
    host: '127.0.0.1', port: 0, key, allowInsecure: false, allowWildcard: false,
    ...options.pingIntervalMs === undefined ? {} : { pingIntervalMs: options.pingIntervalMs },
    ...options.log === undefined ? {} : { log: (_level, message) => { options.log?.(message) } },
  })
  servers.push(server)
  await server.listen()
  return { server, key }
}

/**
 * A slow link in front of the relay: relay-to-client bytes trickle through at `bytesPerSecond`, the
 * other direction passes freely (like a Tailscale DERP path under load).
 * @returns the relay URL through the slow link.
 */
async function slowLink(server: RelayServer, bytesPerSecond: number): Promise<string> {
  const proxy = net.createServer((down) => {
    const up = net.connect(server.port, '127.0.0.1')
    down.pipe(up)
    const queue: Buffer[] = []
    let queued = 0
    up.on('data', (chunk: Buffer) => {
      queue.push(chunk)
      queued += chunk.length
      if (queued > 64 * 1024) up.pause()
    })
    const tick = setInterval(() => {
      let budget = Math.floor(bytesPerSecond / 50)
      while (budget > 0 && queue.length > 0) {
        const chunk = queue[0]!
        const part = chunk.subarray(0, budget)
        if (part.length === chunk.length) queue.shift()
        else queue[0] = chunk.subarray(budget)
        queued -= part.length
        budget -= part.length
        down.write(part)
      }
      if (queued < 32 * 1024) up.resume()
    }, 20)
    const end = (): void => {
      clearInterval(tick)
      up.destroy()
      down.destroy()
    }
    for (const socket of [up, down]) {
      socket.on('close', end)
      socket.on('error', end)
    }
  })
  proxies.push(proxy)
  await new Promise<void>((resolve) => { proxy.listen(0, '127.0.0.1', resolve) })
  return server.url.replace(`:${server.port}/`, `:${(proxy.address() as net.AddressInfo).port}/`)
}

/** Connect as an address; resolves with the socket, or rejects with the HTTP status. */
function connect(server: RelayServer, key: string, address: string, options: { url?: string; autoPong?: boolean } = {}): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(options.url ?? server.url, {
      headers: { authorization: `Bearer ${key}`, [ADDRESS_HEADER]: address },
      autoPong: options.autoPong ?? true,
      maxPayload: 2 * 1024 * 1024,
    })
    sockets.push(socket)
    socket.once('open', () => { resolve(socket) })
    socket.once('unexpected-response', (_request, response) => { reject(new Error(String(response.statusCode))) })
    socket.once('error', reject)
  })
}

function next(socket: WebSocket): Promise<Buffer> {
  return new Promise((resolve) => { socket.once('message', (data: Buffer) => { resolve(data) }) })
}

describe('frames', () => {
  it('round-trips and rejects malformed bytes', () => {
    const frame = decodeFrame(encodeFrame(FrameType.data, 'm123', Buffer.from('payload')))
    expect(frame).toMatchObject({ type: FrameType.data, address: 'm123' })
    expect(frame?.payload.toString()).toBe('payload')
    expect(decodeFrame(Buffer.from([1]))).toBeUndefined()
    expect(decodeFrame(Buffer.from([9, 1, 65]))).toBeUndefined()
    expect(decodeFrame(Buffer.from([1, 10, 65]))).toBeUndefined()
    expect(decodeFrame(Buffer.from([1, 1, 0x2f]))).toBeUndefined()
    expect(() => encodeFrame(FrameType.data, 'bad address')).toThrow(TypeError)
  })
})

describe('network rules', () => {
  it('classifies loopback and wildcard addresses in every spelling', () => {
    expect(['127.0.0.1', '127.9.9.9', '::1', '[::1]', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', 'localhost'].every(isLoopbackHost)).toBe(true)
    expect(['192.168.1.2', '::2', 'example.com', 'fe80::1%lo0'].some(isLoopbackHost)).toBe(false)
    expect(['0.0.0.0', '::', '0:0::0', '::ffff:0.0.0.0'].every(isWildcardHost)).toBe(true)
    expect(isWildcardHost('10.0.0.1')).toBe(false)
    expect(isWildcardHost('relay')).toBe(false)
  })

  it('keeps listeners on loopback or TLS unless insecure transport is allowed', () => {
    const base = { tls: false, allowInsecure: false, allowWildcard: false }
    expect(listenProblem({ ...base, host: '127.0.0.1' })).toBeUndefined()
    expect(listenProblem({ ...base, host: 'localhost' })).toMatch(/IP address/)
    expect(listenProblem({ ...base, host: '0.0.0.0' })).toMatch(/every interface/)
    expect(listenProblem({ ...base, host: '0.0.0.0', allowWildcard: true, tls: true })).toBeUndefined()
    expect(listenProblem({ ...base, host: '192.168.1.5' })).toMatch(/no TLS/)
    expect(listenProblem({ ...base, host: '192.168.1.5', tls: true })).toBeUndefined()
    expect(listenProblem({ ...base, host: '192.168.1.5', allowInsecure: true })).toBeUndefined()
    // A Tailscale address (100.64.0.0/10) is an ordinary non-loopback address.
    expect(listenProblem({ ...base, host: '100.82.2.33' })).toMatch(/no TLS/)
    expect(listenProblem({ ...base, host: '100.82.2.33', allowInsecure: true })).toBeUndefined()
  })

  it('accepts wss everywhere and plain ws only on loopback unless allowed', () => {
    expect(relayUrlProblem('wss://relay.example.com/aio-relay/v1', false)).toBeUndefined()
    expect(relayUrlProblem('ws://127.0.0.1:7400/aio-relay/v1', false)).toBeUndefined()
    expect(relayUrlProblem('ws://relay.example.com/aio-relay/v1', false)).toMatch(/plain ws/)
    expect(relayUrlProblem('ws://relay.example.com/aio-relay/v1', true)).toBeUndefined()
    expect(relayUrlProblem('ws://100.82.2.33:7400/aio-relay/v1', false)).toMatch(/plain ws/)
    expect(relayUrlProblem('ws://100.82.2.33:7400/aio-relay/v1', true)).toBeUndefined()
    expect(relayUrlProblem('https://relay.example.com', false)).toMatch(/wss/)
    expect(relayUrlProblem('wss://user:pw@relay.example.com', false)).toMatch(/credentials/)
    expect(relayUrlProblem('not a url', false)).toMatch(/not a relay address/)
  })

  it('compares secrets and limits repeated failures', () => {
    expect(secretsEqual('a'.repeat(20), 'a'.repeat(20))).toBe(true)
    expect(secretsEqual('a'.repeat(20), 'b'.repeat(20))).toBe(false)
    let now = 0
    const limiter = new FailureLimiter(2, 1000, () => now)
    expect(limiter.fail('x')).toBe(false)
    expect(limiter.blocked('x')).toBe(false)
    expect(limiter.fail('x')).toBe(true)
    expect(limiter.blocked('x')).toBe(true)
    now = 1000
    expect(limiter.blocked('x')).toBe(false)
  })
})

describe('RelayServer', () => {
  it('refuses unsafe settings and short keys at construction', () => {
    expect(() => new RelayServer({ host: '0.0.0.0', port: 0, key: createRelayKey(), allowInsecure: false, allowWildcard: false })).toThrow(/every interface/)
    expect(() => new RelayServer({ host: '127.0.0.1', port: 0, key: 'short', allowInsecure: false, allowWildcard: false })).toThrow(/16 characters/)
  })

  it('forwards frames between addresses and reports absent ones', async () => {
    const { server, key } = await relay()
    const a = await connect(server, key, 'maaa')
    const b = await connect(server, key, 'mbbb')
    const received = next(b)
    a.send(encodeFrame(FrameType.data, 'mbbb', Buffer.from('hello')))
    const frame = decodeFrame(await received)
    expect(frame).toMatchObject({ type: FrameType.data, address: 'maaa' })
    expect(frame?.payload.toString()).toBe('hello')
    const gone = next(a)
    a.send(encodeFrame(FrameType.data, 'mnobody', Buffer.from('x')))
    expect(decodeFrame(await gone)).toMatchObject({ type: FrameType.gone, address: 'mnobody' })
    expect(server.stats).toMatchObject({ clients: 2, forwardedFrames: 1, forwardedBytes: 5 })
  })

  it('refuses a wrong key, a taken address, and a malformed address', async () => {
    const { server, key } = await relay()
    await expect(connect(server, 'x'.repeat(20), 'maaa')).rejects.toThrow('401')
    await connect(server, key, 'maaa')
    await expect(connect(server, key, 'maaa')).rejects.toThrow('409')
    await expect(connect(server, key, 'bad address!')).rejects.toThrow('400')
  })

  it('refuses a source after repeated wrong keys', async () => {
    const { server, key } = await relay()
    for (let attempt = 0; attempt < 10; attempt += 1) await expect(connect(server, 'y'.repeat(20), 'maaa')).rejects.toThrow('401')
    await expect(connect(server, key, 'maaa')).rejects.toThrow('429')
  })

  it('answers health checks and nothing else over plain HTTP', async () => {
    const { server } = await relay()
    const base = `http://127.0.0.1:${server.port}`
    expect((await fetch(`${base}/aio-relay/v1/health`)).status).toBe(200)
    expect((await fetch(`${base}/other`)).status).toBe(404)
  })

  it('keeps a client on a slow link whose answers to pings wait behind the data queued to it', async () => {
    const logs: string[] = []
    const { server, key } = await relay(undefined, { pingIntervalMs: 1000, log: (m) => { logs.push(m) } })
    const slow = await connect(server, key, 'mslow', { url: await slowLink(server, 2 * 1024 * 1024) })
    const sender = await connect(server, key, 'msend')
    let received = 0
    let closed = false
    slow.on('message', (data: Buffer) => { received += data.length })
    slow.on('close', () => { closed = true })
    const chunk = Buffer.alloc(512 * 1024, 7)
    for (let i = 0; i < 24; i += 1) sender.send(encodeFrame(FrameType.data, 'mslow', chunk))
    const total = 24 * (chunk.length + 7)
    const deadline = Date.now() + 15_000
    while (received < total && !closed && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 50) })
    expect(logs.filter(m => m.includes('disconnected'))).toEqual([])
    expect(closed).toBe(false)
    expect(received).toBe(total)
    expect(server.stats.clients).toBe(2)
  }, 20_000)

  it('drops a client that stays silent for two checks, and says why', async () => {
    const logs: string[] = []
    const { server, key } = await relay(undefined, { pingIntervalMs: 100, log: (m) => { logs.push(m) } })
    const mute = await connect(server, key, 'mmute', { autoPong: false })
    const live = await connect(server, key, 'mlive')
    const started = Date.now()
    const closedAfter = await new Promise<number>((resolve) => { mute.on('close', () => { resolve(Date.now() - started) }) })
    expect(closedAfter).toBeGreaterThanOrEqual(150)
    expect(live.readyState).toBe(WebSocket.OPEN)
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    expect(logs.find(m => m.includes('mmute disconnected'))).toMatch(/no answer to pings/)
    live.close()
    await new Promise((resolve) => { live.on('close', resolve) })
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    expect(logs.find(m => m.includes('mlive disconnected'))).toMatch(/closed by the client \(code 1005\)/)
  })
})
