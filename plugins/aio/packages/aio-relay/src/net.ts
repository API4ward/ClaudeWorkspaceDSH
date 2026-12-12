/** Address classification, listen rules, key comparison, and the failed-attempt limiter shared by the relay and its clients. */
import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

/** A parsed IP literal: IPv4 octets (also for IPv4-mapped IPv6), or compressed IPv6 text. */
type ParsedIp = { readonly v: 4; readonly octets: readonly number[] } | { readonly v: 6; readonly text: string }

function parseIp(host: string): ParsedIp | undefined {
  const bare = host.replace(/^\[|\]$/g, '')
  if (isIP(bare) === 4) return { v: 4, octets: bare.split('.').map(Number) }
  if (isIP(bare) !== 6) return undefined
  let text: string
  try {
    text = new URL(`http://[${bare}]`).hostname.slice(1, -1)
  } catch {
    // A zoned link-local literal has no URL form; it is neither loopback nor wildcard.
    return { v: 6, text: bare.toLowerCase() }
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(text)
  if (mapped !== null) {
    const high = Number.parseInt(mapped[1] ?? '0', 16)
    const low = Number.parseInt(mapped[2] ?? '0', 16)
    return { v: 4, octets: [high >> 8, high & 255, low >> 8, low & 255] }
  }
  return { v: 6, text }
}

/**
 * Whether a host stays on this machine.
 * @param host - an IP literal or host name.
 * @returns true for 127.0.0.0/8, `::1`, their mapped forms, and `localhost`.
 */
export function isLoopbackHost(host: string): boolean {
  if (host.toLowerCase() === 'localhost') return true
  const ip = parseIp(host)
  if (ip === undefined) return false
  return ip.v === 4 ? ip.octets[0] === 127 : ip.text === '::1'
}

/**
 * Whether a literal address means every interface.
 * @param host - an IP literal.
 * @returns true for `0.0.0.0`, `::`, and their spellings.
 */
export function isWildcardHost(host: string): boolean {
  const ip = parseIp(host)
  if (ip === undefined) return false
  return ip.v === 4 ? ip.octets.every(octet => octet === 0) : ip.text === '::'
}

/** Listener settings the listen rules check. */
export interface ListenSettings {
  readonly host: string
  /** Whether a TLS certificate is configured. */
  readonly tls: boolean
  /** The operator's explicit opt-in to plain WebSocket beyond loopback. */
  readonly allowInsecure: boolean
  /** Whether listening on every interface is acceptable (standalone relay only). */
  readonly allowWildcard: boolean
}

/**
 * Check a listener's settings.
 * @param settings - host, TLS, and the opt-ins.
 * @returns a message naming the problem, or undefined when the settings are acceptable.
 */
export function listenProblem(settings: ListenSettings): string | undefined {
  const bare = settings.host.replace(/^\[|\]$/g, '')
  if (isIP(bare) === 0) return `the listen host must be an IP address of this machine, not "${settings.host}"`
  if (isWildcardHost(bare) && !settings.allowWildcard) {
    return `the listen host ${settings.host} would listen on every interface; name one address of this machine`
  }
  if (!isLoopbackHost(bare) && !settings.tls && !settings.allowInsecure) {
    return `the listen host ${settings.host} is reachable from the network but no TLS certificate is set; `
      + 'configure TLS, put a TLS reverse proxy in front of a 127.0.0.1 listener, or explicitly allow insecure transport'
  }
  return undefined
}

/**
 * Check a relay address a client is about to connect to.
 * @param url - relay WebSocket URL.
 * @param allowInsecure - the explicit opt-in to plain WebSocket beyond loopback.
 * @returns a message naming the problem, or undefined when the URL is acceptable.
 */
export function relayUrlProblem(url: string, allowInsecure: boolean): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return `"${url}" is not a relay address`
  }
  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return 'a relay address starts with wss:// (or ws:// on this machine)'
  if (parsed.username !== '' || parsed.password !== '') return 'a relay address must not carry credentials'
  if (parsed.protocol === 'ws:' && !isLoopbackHost(parsed.hostname) && !allowInsecure) {
    return 'plain ws:// is only allowed for a relay on this machine; use wss:// or explicitly allow insecure transport'
  }
  return undefined
}

/**
 * Compare a presented secret with the expected one in constant time.
 * @param presented - secret from the request.
 * @param expected - configured secret.
 * @returns whether they are equal.
 */
export function secretsEqual(presented: string, expected: string): boolean {
  const left = createHash('sha256').update(presented, 'utf8').digest()
  const right = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(left, right)
}

/**
 * Limits guessing: after `maxFailures` failed attempts from one source within
 * `windowMs`, that source is refused until the window passes.
 */
export class FailureLimiter {
  private readonly failures = new Map<string, { count: number; since: number }>()

  /**
   * @param maxFailures - failed attempts allowed per window.
   * @param windowMs - window length in milliseconds.
   * @param now - clock.
   */
  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Whether a source is currently refused.
   * @param source - remote address or relay address.
   * @returns true while it has used up its attempts.
   */
  blocked(source: string): boolean {
    const entry = this.current(source)
    return entry !== undefined && entry.count >= this.maxFailures
  }

  /**
   * Record one failed attempt.
   * @param source - remote address or relay address.
   * @returns whether this failure used up the source's attempts.
   */
  fail(source: string): boolean {
    const entry = this.current(source) ?? { count: 0, since: this.now() }
    entry.count += 1
    this.failures.set(source, entry)
    if (this.failures.size > 10_000) {
      for (const key of [...this.failures.keys()]) this.current(key)
    }
    return entry.count === this.maxFailures
  }

  private current(source: string): { count: number; since: number } | undefined {
    const entry = this.failures.get(source)
    if (entry === undefined) return undefined
    if (this.now() - entry.since >= this.windowMs) {
      this.failures.delete(source)
      return undefined
    }
    return entry
  }
}
