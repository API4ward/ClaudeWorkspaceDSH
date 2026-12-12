/**
 * End-to-end channels over an in-memory relay that records every payload and can
 * tamper with them: only the holder of the pairing can open a channel, and the
 * relay sees only ciphertext it can neither alter nor replay.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ChannelEndpoint, ChannelError } from '../src/channel.ts'
import type { Channel } from '../src/channel.ts'
import { Mux, RpcError } from '../src/mux.ts'

const TOKEN = 'aio_test-token-0123456789abcdefghijklmnopqrstuvw'
const PSK = createHash('sha256').update(TOKEN).digest()

type Tamper = (from: string, to: string, payload: Buffer) => Buffer | undefined

/** Two endpoints joined by a fake relay; `tamper` may rewrite or drop payloads. */
function pair(tamper: Tamper = (_f, _t, p) => p) {
  const seen: Buffer[] = []
  const endpoints = new Map<string, ChannelEndpoint>()
  const accepted: { channel: Channel; peerId: string }[] = []
  const failures: string[] = []
  const send = (from: string) => (to: string, payload: Uint8Array): boolean => {
    const bytes = Buffer.from(payload)
    seen.push(bytes)
    const delivered = tamper(from, to, bytes)
    const target = endpoints.get(to)
    if (target === undefined) return false
    if (delivered !== undefined) queueMicrotask(() => { target.receive(from, delivered) })
    return true
  }
  const make = (address: string): ChannelEndpoint => new ChannelEndpoint({
    send: send(address),
    pairing: pairId => (pairId === 'p0000000000000001' ? { peerId: 'peer-a', psk: PSK } : undefined),
    blocked: from => failures.filter(f => f === from).length >= 3,
    failed: (from) => { failures.push(from) },
    accepted: (channel, peerId) => { accepted.push({ channel, peerId }) },
    timeoutMs: 500,
  })
  endpoints.set('ma', make('ma'))
  endpoints.set('mb', make('mb'))
  return { a: endpoints.get('ma')!, b: endpoints.get('mb')!, seen, accepted, failures }
}

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 5) })

describe('ChannelEndpoint', () => {
  it('opens an authenticated channel and carries messages both ways as ciphertext', async () => {
    const { a, accepted, seen } = pair()
    const channel = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    expect(accepted).toHaveLength(1)
    expect(accepted[0]?.peerId).toBe('peer-a')
    const fromA: string[] = []
    const fromB: string[] = []
    accepted[0]!.channel.onMessage = (m) => { fromA.push(m.toString()) }
    channel.onMessage = (m) => { fromB.push(m.toString()) }
    channel.send(Buffer.from('secret file content from A'))
    accepted[0]!.channel.send(Buffer.from('secret answer from B'))
    await tick()
    expect(fromA).toEqual(['secret file content from A'])
    expect(fromB).toEqual(['secret answer from B'])
    const wire = Buffer.concat(seen).toString('latin1')
    expect(wire).not.toContain('secret')
    expect(wire).not.toContain(TOKEN)
    expect(Buffer.concat(seen).includes(PSK)).toBe(false)
  })

  it('refuses a wrong token and an unknown pairing as unauthorized', async () => {
    const { a, accepted, failures } = pair()
    const wrong = createHash('sha256').update('aio_wrong').digest()
    await expect(a.open('mb', 'p0000000000000001', wrong)).rejects.toMatchObject({ end: 'unauthorized' })
    await expect(a.open('mb', 'p00000000000000ff', PSK)).rejects.toMatchObject({ end: 'unauthorized' })
    await tick()
    expect(accepted).toHaveLength(0)
    expect(failures).toEqual(['ma'])
  })

  it('stops answering a relay address after repeated unknown pairings', async () => {
    const { a } = pair()
    for (let i = 0; i < 3; i += 1) await expect(a.open('mb', 'p00000000000000ff', PSK)).rejects.toBeInstanceOf(ChannelError)
    await expect(a.open('mb', 'p0000000000000001', PSK)).rejects.toMatchObject({ end: 'unreachable' })
  })

  it('defeats a relay that swaps the public keys', async () => {
    const { a, accepted } = pair((_from, _to, payload) => {
      if (payload[0] === 1 || payload[0] === 2) {
        const copy = Buffer.from(payload)
        copy[9] = (copy[9] ?? 0) ^ 0xff
        return copy
      }
      return payload
    })
    await expect(a.open('mb', 'p0000000000000001', PSK)).rejects.toMatchObject({ end: 'unauthorized' })
    await tick()
    expect(accepted).toHaveLength(0)
  })

  it('ends a channel whose frame was altered or replayed', async () => {
    let flip = false
    let last: Buffer | undefined
    const { a, accepted } = pair((_from, _to, payload) => {
      if (payload[0] === 4 && flip) {
        const copy = Buffer.from(payload)
        copy[copy.length - 1] = (copy[copy.length - 1] ?? 0) ^ 1
        return copy
      }
      if (payload[0] === 4) last = payload
      return payload
    })
    const channel = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    const remote = accepted[0]!.channel
    const ends: string[] = []
    remote.onEnd = (end) => { ends.push(end) }
    channel.send(Buffer.from('one'))
    await tick()
    remote.receive(last!)
    expect(ends).toEqual(['corrupt'])

    const second = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    const other = accepted[1]!.channel
    other.onEnd = (end) => { ends.push(end) }
    flip = true
    second.send(Buffer.from('two'))
    await tick()
    expect(ends).toEqual(['corrupt', 'corrupt'])
  })

  it('tells the other side when it holds no such channel, and on revocation', async () => {
    const { a, b, accepted } = pair()
    const channel = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    const ends: string[] = []
    channel.onEnd = (end) => { ends.push(end) }
    b.endPeer('peer-a')
    await tick()
    expect(ends).toEqual(['stale'])
    expect(accepted[0]!.channel.open).toBe(false)

    const again = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    b.close()
    again.onEnd = (end) => { ends.push(end) }
    again.send(Buffer.from('after a restart'))
    await tick()
    expect(ends).toEqual(['stale', 'stale'])
  })

  it('reports an absent machine as unreachable', async () => {
    const { a } = pair()
    await expect(a.open('mnobody', 'p0000000000000001', PSK)).rejects.toMatchObject({ end: 'unreachable' })
    const pending = a.open('mb', 'p0000000000000001', PSK)
    a.gone('mb')
    await expect(pending).rejects.toMatchObject({ end: 'unreachable' })
  })
})

describe('Mux', () => {
  async function connected() {
    const { a, accepted } = pair()
    const channel = await a.open('mb', 'p0000000000000001', PSK)
    await tick()
    const congestion = { congested: () => false, drained: () => Promise.resolve() }
    const served: string[] = []
    const server = new Mux(accepted[0]!.channel, congestion, (open, stream) => {
      if (open.kind === 'rpc') {
        Mux.answer(stream, open.method, open.params, (method, params) => {
          served.push(method)
          if (method === 'fail') return Promise.reject(new RpcError('not-found', 'no such thing'))
          if (method === 'hang') return new Promise(() => undefined)
          return Promise.resolve({ echo: params })
        })
        return
      }
      const body: Buffer[] = []
      stream.on.data = (chunk) => { body.push(chunk) }
      stream.on.end = () => {
        stream.head(200, { 'content-type': 'text/plain' })
        stream.write(Buffer.concat([Buffer.from(`${open.method} ${open.path}: `), ...body]))
        stream.end()
      }
    })
    return { client: new Mux(channel, congestion), server, served }
  }

  it('answers calls, carries failures, and times out', async () => {
    const { client } = await connected()
    await expect(client.call('echo', { x: 1 }, 1000)).resolves.toEqual({ echo: { x: 1 } })
    await expect(client.call('fail', {}, 1000)).rejects.toMatchObject({ code: 'not-found', message: 'no such thing' })
    await expect(client.call('hang', {}, 50)).rejects.toMatchObject({ code: 'timeout' })
  })

  it('streams a request body and a response', async () => {
    const { client } = await connected()
    const stream = client.openStream({ kind: 'http', method: 'POST', path: '/api/x', headers: {} })
    const result = new Promise<{ status: number; body: string }>((resolve) => {
      let status = 0
      const parts: Buffer[] = []
      stream.on.head = (s) => { status = s }
      stream.on.data = (chunk) => { parts.push(chunk) }
      stream.on.end = () => { resolve({ status, body: Buffer.concat(parts).toString() }) }
    })
    stream.write(Buffer.alloc(600 * 1024, 'a'))
    stream.end()
    const { status, body } = await result
    expect(status).toBe(200)
    expect(body.startsWith('POST /api/x: aaa')).toBe(true)
    expect(body.length).toBe('POST /api/x: '.length + 600 * 1024)
  })

  it('fails pending calls when the channel ends', async () => {
    const { client } = await connected()
    const pending = client.call('hang', {}, 5000)
    client.close()
    await expect(pending).rejects.toMatchObject({ code: 'unreachable' })
    await expect(client.call('echo', {}, 1000)).rejects.toMatchObject({ code: 'unreachable' })
  })
})
