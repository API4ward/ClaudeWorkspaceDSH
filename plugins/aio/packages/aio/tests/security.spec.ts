/** Pairing codes carry exactly what the other machine needs, and nothing malformed is accepted. */
import { describe, expect, it } from 'vitest'
import { createToken, decodePairingCode, encodePairingCode, relayLabel, tokenDigest } from '../src/security.ts'

describe('pairing codes', () => {
  const parts = {
    relayUrl: 'wss://relay.example.com/aio-relay/v1', relayKey: 'aiorelay_0123456789abcdef', address: 'm0123',
    pairId: 'p0123456789abcdef', token: createToken(), name: 'B',
  }

  it('round-trips', () => {
    const code = encodePairingCode(parts)
    expect(code.startsWith('aio1.')).toBe(true)
    expect(decodePairingCode(`  ${code}\n`)).toEqual(parts)
  })

  it('rejects anything else', () => {
    const json = (value: unknown): string => `aio1.${Buffer.from(JSON.stringify(value)).toString('base64url')}`
    expect(decodePairingCode('hello')).toBeUndefined()
    expect(decodePairingCode('aio1.!!!')).toBeUndefined()
    expect(decodePairingCode(json(null))).toBeUndefined()
    expect(decodePairingCode(json({ v: 2 }))).toBeUndefined()
    const valid = { v: 1, r: parts.relayUrl, k: parts.relayKey, a: parts.address, p: parts.pairId, t: parts.token, n: 'B' }
    expect(decodePairingCode(json(valid))).toBeDefined()
    expect(decodePairingCode(json({ ...valid, t: 'short' }))).toBeUndefined()
    expect(decodePairingCode(json({ ...valid, a: 'bad address' }))).toBeUndefined()
    expect(decodePairingCode(json({ ...valid, p: 'x' }))).toBeUndefined()
    expect(decodePairingCode(json({ ...valid, k: 'short' }))).toBeUndefined()
  })

  it('digests tokens and labels relays', () => {
    expect(tokenDigest('x')).toMatch(/^[0-9a-f]{64}$/)
    expect(createToken()).not.toBe(createToken())
    expect(relayLabel('wss://relay.example.com:8443/aio-relay/v1')).toBe('relay.example.com:8443')
    expect(relayLabel('nonsense')).toBe('nonsense')
  })
})
