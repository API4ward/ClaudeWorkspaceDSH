/** Secrets of the All-in-one service: tokens, their digests, machine addresses, and pairing codes. */
import { createHash, randomBytes } from 'node:crypto'
import { isRelayAddress } from '@deepseek-ai/dsh-aio-relay'

const TOKEN_PATTERN = /^aio_[A-Za-z0-9_-]{43}$/
const PAIR_ID_PATTERN = /^p[0-9a-f]{16}$/
const CODE_PREFIX = 'aio1.'

/**
 * Mint a fresh access token: 32 random bytes.
 * @returns the token text.
 */
export function createToken(): string {
  return `aio_${randomBytes(32).toString('base64url')}`
}

/**
 * Digest a token; both the stored form and the channel's pre-shared key.
 * @param token - the token text.
 * @returns lowercase hex SHA-256.
 */
export function tokenDigest(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * A fresh random id.
 * @param prefix - leading letter(s).
 * @param bytes - random bytes.
 * @returns prefix followed by lowercase hex.
 */
export function randomId(prefix: string, bytes: number): string {
  return `${prefix}${randomBytes(bytes).toString('hex')}`
}

/** Everything a machine needs to connect to the machine that issued a pairing. */
export interface PairingCode {
  /** Relay WebSocket URL. */
  readonly relayUrl: string
  /** Relay access key. */
  readonly relayKey: string
  /** Issuer's address on the relay. */
  readonly address: string
  /** Pairing id at the issuer. */
  readonly pairId: string
  readonly token: string
  /** Name the issuer gives itself. */
  readonly name: string
}

/**
 * Encode a pairing code.
 * @param code - its parts.
 * @returns `aio1.` followed by base64url JSON.
 */
export function encodePairingCode(code: PairingCode): string {
  const json = JSON.stringify({ v: 1, r: code.relayUrl, k: code.relayKey, a: code.address, p: code.pairId, t: code.token, n: code.name })
  return `${CODE_PREFIX}${Buffer.from(json, 'utf8').toString('base64url')}`
}

/**
 * Decode a pairing code.
 * @param text - pasted code; surrounding whitespace is ignored.
 * @returns its parts, or undefined when it is not a valid code.
 */
export function decodePairingCode(text: string): PairingCode | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith(CODE_PREFIX)) return undefined
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(trimmed.slice(CODE_PREFIX.length), 'base64url').toString('utf8'))
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { v, r, k, a, p, t, n } = value as Record<string, unknown>
  if (v !== 1 || typeof r !== 'string' || typeof k !== 'string' || typeof a !== 'string'
    || typeof p !== 'string' || typeof t !== 'string' || typeof n !== 'string') return undefined
  if (!isRelayAddress(a) || !PAIR_ID_PATTERN.test(p) || !TOKEN_PATTERN.test(t) || k.length < 16) return undefined
  return { relayUrl: r, relayKey: k, address: a, pairId: p, token: t, name: n.slice(0, 80) }
}

/**
 * Host and port of a relay URL for display.
 * @param url - relay URL.
 * @returns `host:port`.
 */
export function relayLabel(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
