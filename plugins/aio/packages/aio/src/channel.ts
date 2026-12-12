/**
 * End-to-end encrypted channels between two machines over an untrusted relay.
 *
 * Handshake (pre-shared-key authenticated, ephemeral X25519, like Noise NNpsk0):
 *   HS1  A→B  [session id 8][A ephemeral public 32][pair id]
 *   HS2  B→A  [session id 8][B ephemeral public 32][MAC_B 32]
 *   HS3  A→B  [session id 8][MAC_A 32]
 *   RESET     [session id 8]  — "I hold no such channel" (unknown session, or a revoked pairing);
 *             unauthenticated, so at worst a relay uses it to make a machine handshake again.
 * PSK = SHA-256(token); B stores only this digest. Keys come from
 * HKDF-SHA256(X25519 shared secret, salt = PSK, info = transcript); a relay
 * that swaps a public key cannot produce a valid MAC, so it can neither read,
 * alter, nor impersonate. Data frames are AES-256-GCM with a per-direction
 * counter as nonce; a counter that does not increase closes the channel.
 */
import {
  createCipheriv, createDecipheriv, createHmac, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual,
} from 'node:crypto'
import type { KeyObject } from 'node:crypto'

/** Payload kinds inside a relay frame. */
const Kind = { hs1: 1, hs2: 2, hs3: 3, data: 4, reset: 5 } as const

const SESSION_ID_BYTES = 8
const KEY_BYTES = 32
const TAG_BYTES = 16
const INFO_PREFIX = Buffer.from('aio-e2e-v1', 'utf8')

/** Largest plaintext one data frame carries. */
export const MAX_PLAINTEXT_BYTES = 512 * 1024

/** How a channel ended. */
export type ChannelEnd =
  | 'closed'
  /** The other side failed authentication (wrong or revoked pairing). */
  | 'unauthorized'
  /** No answer within the time limit, or the other side left the relay. */
  | 'unreachable'
  /** A frame failed decryption or arrived out of order. */
  | 'corrupt'
  /** The other side no longer holds this channel; a new handshake is needed and nothing sent was processed. */
  | 'stale'

/** A channel that could not be opened, or ended, and why. */
export class ChannelError extends Error {
  /** @param end - why the channel is not available. */
  constructor(readonly end: ChannelEnd) {
    super(`channel ${end}`)
    this.name = 'ChannelError'
  }
}

/** Sends a payload to an address on the relay; returns false when the relay is not connected. */
export type RelaySend = (to: string, payload: Uint8Array) => boolean

/** What the responder knows about a pairing. */
export interface PairingSecret {
  /** Local id of the peer this pairing belongs to. */
  readonly peerId: string
  /** SHA-256 of the token. */
  readonly psk: Buffer
}

function rawPublicKey(key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' })
  return Buffer.from(String(jwk.x), 'base64url')
}

function importPublicKey(raw: Buffer): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: raw.toString('base64url') }, format: 'jwk' })
}

function deriveKeys(shared: Buffer, psk: Buffer, transcript: Buffer): { ab: Buffer; ba: Buffer; mac: Buffer } {
  const okm = Buffer.from(hkdfSync('sha256', shared, psk, transcript, KEY_BYTES * 3))
  return { ab: okm.subarray(0, KEY_BYTES), ba: okm.subarray(KEY_BYTES, KEY_BYTES * 2), mac: okm.subarray(KEY_BYTES * 2) }
}

function transcriptOf(sessionId: Buffer, pairId: string, ephA: Buffer, ephB: Buffer): Buffer {
  return Buffer.concat([INFO_PREFIX, sessionId, Buffer.from(pairId, 'utf8'), ephA, ephB])
}

function macOf(key: Buffer, role: 'A' | 'B'): Buffer {
  return createHmac('sha256', key).update(role).digest()
}

function equal(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

/** One established, encrypted channel. */
export class Channel {
  private sendCounter = 0n
  private receiveCounter = -1n
  private ended: ChannelEnd | undefined
  /** Receives each decrypted message. */
  onMessage: (message: Buffer) => void = () => undefined
  /** Runs once when the channel ends. */
  onEnd: (end: ChannelEnd) => void = () => undefined

  /**
   * @param sessionId - 8 random bytes chosen by the initiator.
   * @param peerAddress - relay address of the other machine.
   * @param pairId - pairing this channel authenticates.
   * @param sendKey - AES key for outgoing frames.
   * @param receiveKey - AES key for incoming frames.
   * @param relay - payload sender.
   */
  constructor(
    readonly sessionId: Buffer,
    readonly peerAddress: string,
    readonly pairId: string,
    private readonly sendKey: Buffer,
    private readonly receiveKey: Buffer,
    private readonly relay: RelaySend,
  ) {}

  /** Whether the channel still carries messages. */
  get open(): boolean {
    return this.ended === undefined
  }

  /**
   * Encrypt and send one message.
   * @param message - plaintext of at most {@link MAX_PLAINTEXT_BYTES}.
   * @returns whether it was handed to the relay.
   */
  send(message: Uint8Array): boolean {
    if (this.ended !== undefined) return false
    if (message.length > MAX_PLAINTEXT_BYTES) throw new RangeError('channel message too large')
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(this.sendCounter)
    this.sendCounter += 1n
    const header = Buffer.concat([Buffer.from([Kind.data]), this.sessionId, counter])
    const cipher = createCipheriv('aes-256-gcm', this.sendKey, Buffer.concat([Buffer.alloc(4), counter]))
    cipher.setAAD(header)
    const body = Buffer.concat([cipher.update(message), cipher.final(), cipher.getAuthTag()])
    const sent = this.relay(this.peerAddress, Buffer.concat([header, body]))
    if (!sent) this.end('unreachable')
    return sent
  }

  /**
   * Decrypt one data frame addressed to this channel.
   * @param frame - the whole payload, header included.
   */
  receive(frame: Buffer): void {
    if (this.ended !== undefined) return
    const headerLength = 1 + SESSION_ID_BYTES + 8
    if (frame.length < headerLength + TAG_BYTES) {
      this.end('corrupt')
      return
    }
    const header = frame.subarray(0, headerLength)
    const counterBytes = frame.subarray(1 + SESSION_ID_BYTES, headerLength)
    const counter = counterBytes.readBigUInt64BE()
    if (counter <= this.receiveCounter) {
      this.end('corrupt')
      return
    }
    const body = frame.subarray(headerLength, frame.length - TAG_BYTES)
    const tag = frame.subarray(frame.length - TAG_BYTES)
    let message: Buffer
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.receiveKey, Buffer.concat([Buffer.alloc(4), counterBytes]))
      decipher.setAAD(header)
      decipher.setAuthTag(tag)
      message = Buffer.concat([decipher.update(body), decipher.final()])
    } catch {
      this.end('corrupt')
      return
    }
    this.receiveCounter = counter
    this.onMessage(message)
  }

  /**
   * End the channel locally.
   * @param end - why.
   */
  end(end: ChannelEnd = 'closed'): void {
    if (this.ended !== undefined) return
    this.ended = end
    this.onEnd(end)
  }
}

/** A handshake the initiator is waiting on. */
interface Initiating {
  readonly pairId: string
  readonly psk: Buffer
  readonly to: string
  readonly privateKey: KeyObject
  readonly publicKey: Buffer
  readonly resolve: (channel: Channel) => void
  readonly reject: (error: ChannelError) => void
  readonly timer: NodeJS.Timeout
}

/** A handshake the responder is waiting on. */
interface Responding {
  readonly from: string
  readonly peerId: string | undefined
  readonly pairId: string
  readonly expectedMac: Buffer
  readonly keys: { readonly ab: Buffer; readonly ba: Buffer }
  readonly timer: NodeJS.Timeout
}

/** Options of a {@link ChannelEndpoint}. */
export interface ChannelEndpointOptions {
  /** Sends a payload through the relay. */
  readonly send: RelaySend
  /** Looks up the secret of a pairing this machine issued; undefined for unknown pairings. */
  readonly pairing: (pairId: string) => PairingSecret | undefined
  /** Whether a relay address is refused after failed handshakes. */
  readonly blocked: (from: string) => boolean
  /** Records a failed handshake from a relay address. */
  readonly failed: (from: string) => void
  /** Receives each channel another machine opened to this one. */
  readonly accepted: (channel: Channel, peerId: string) => void
  /** Handshake time limit in milliseconds. */
  readonly timeoutMs: number
}

/** Opens channels to other machines and accepts channels from them, over one relay connection. */
export class ChannelEndpoint {
  private readonly initiating = new Map<string, Initiating>()
  private readonly responding = new Map<string, Responding>()
  private readonly channels = new Map<string, Channel>()
  private readonly peerOf = new WeakMap<Channel, string>()

  /** @param options - relay sender, pairing lookup, limiter, and acceptor. */
  constructor(private readonly options: ChannelEndpointOptions) {}

  /**
   * Open a channel to another machine.
   * @param to - its relay address.
   * @param pairId - the pairing it issued to this machine.
   * @param psk - SHA-256 of the pairing token.
   * @returns the established channel.
   * @throws ChannelError `unauthorized` when the other machine refuses the pairing, `unreachable` without an answer.
   */
  open(to: string, pairId: string, psk: Buffer): Promise<Channel> {
    const sessionId = randomBytes(SESSION_ID_BYTES)
    const key = sessionId.toString('hex')
    const { privateKey, publicKey } = generateKeyPairSync('x25519')
    const raw = rawPublicKey(publicKey)
    return new Promise<Channel>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.initiating.delete(key)
        reject(new ChannelError('unreachable'))
      }, this.options.timeoutMs)
      timer.unref()
      this.initiating.set(key, { pairId, psk, to, privateKey, publicKey: raw, resolve, reject, timer })
      const pair = Buffer.from(pairId, 'utf8')
      const sent = this.options.send(to, Buffer.concat([Buffer.from([Kind.hs1]), sessionId, raw, Buffer.from([pair.length]), pair]))
      if (!sent) {
        clearTimeout(timer)
        this.initiating.delete(key)
        reject(new ChannelError('unreachable'))
      }
    })
  }

  /**
   * Handle a payload from the relay.
   * @param from - sender address.
   * @param payload - opaque payload.
   */
  receive(from: string, payload: Buffer): void {
    if (payload.length < 1 + SESSION_ID_BYTES) return
    const kind = payload[0]
    const sessionId = payload.subarray(1, 1 + SESSION_ID_BYTES)
    const key = sessionId.toString('hex')
    const rest = payload.subarray(1 + SESSION_ID_BYTES)
    if (kind === Kind.data) {
      const channel = this.channels.get(key)
      if (channel?.peerAddress === from) channel.receive(payload)
      else this.options.send(from, Buffer.concat([Buffer.from([Kind.reset]), sessionId]))
      return
    }
    if (kind === Kind.reset) {
      const channel = this.channels.get(key)
      if (channel?.peerAddress === from) channel.end('stale')
      return
    }
    if (kind === Kind.hs1) this.hs1(from, Buffer.from(sessionId), rest)
    else if (kind === Kind.hs2) this.hs2(from, key, rest)
    else if (kind === Kind.hs3) this.hs3(from, key, rest)
  }

  /**
   * The relay reports an address gone: end every channel and handshake with it.
   * @param address - the departed address.
   */
  gone(address: string): void {
    for (const [key, pending] of this.initiating) {
      if (pending.to !== address) continue
      clearTimeout(pending.timer)
      this.initiating.delete(key)
      pending.reject(new ChannelError('unreachable'))
    }
    for (const channel of [...this.channels.values()]) {
      if (channel.peerAddress === address) channel.end('unreachable')
    }
  }

  /**
   * End every channel authenticated by one peer's pairing (on revocation).
   * @param peerId - local peer id.
   */
  endPeer(peerId: string): void {
    for (const channel of [...this.channels.values()]) {
      if (this.peerOf.get(channel) !== peerId) continue
      this.options.send(channel.peerAddress, Buffer.concat([Buffer.from([Kind.reset]), channel.sessionId]))
      channel.end('unauthorized')
    }
  }

  /** End everything. */
  close(): void {
    for (const pending of this.initiating.values()) {
      clearTimeout(pending.timer)
      pending.reject(new ChannelError('closed'))
    }
    this.initiating.clear()
    for (const pending of this.responding.values()) clearTimeout(pending.timer)
    this.responding.clear()
    for (const channel of [...this.channels.values()]) channel.end('closed')
  }

  private register(channel: Channel, peerId?: string): void {
    const key = channel.sessionId.toString('hex')
    this.channels.set(key, channel)
    if (peerId !== undefined) this.peerOf.set(channel, peerId)
    const previous = channel.onEnd
    channel.onEnd = (end) => {
      if (this.channels.get(key) === channel) this.channels.delete(key)
      previous(end)
    }
  }

  private hs1(from: string, sessionId: Buffer, rest: Buffer): void {
    if (rest.length < KEY_BYTES + 1) return
    const key = sessionId.toString('hex')
    if (this.responding.has(key) || this.channels.has(key)) return
    if (this.options.blocked(from)) return
    const ephA = rest.subarray(0, KEY_BYTES)
    const pairLength = rest[KEY_BYTES] ?? 0
    const pairId = rest.subarray(KEY_BYTES + 1, KEY_BYTES + 1 + pairLength).toString('utf8')
    const secret = this.options.pairing(pairId)
    const { privateKey, publicKey } = generateKeyPairSync('x25519')
    const ephB = rawPublicKey(publicKey)
    let shared: Buffer
    try {
      shared = diffieHellman({ privateKey, publicKey: importPublicKey(Buffer.from(ephA)) })
    } catch {
      this.options.failed(from)
      return
    }
    // An unknown pairing still gets an answer, with a MAC no key can verify: the initiator
    // learns "refused" without this machine revealing which pairings exist.
    const psk = secret?.psk ?? randomBytes(KEY_BYTES)
    const keys = deriveKeys(shared, psk, transcriptOf(sessionId, pairId, Buffer.from(ephA), ephB))
    const timer = setTimeout(() => { this.responding.delete(key) }, this.options.timeoutMs)
    timer.unref()
    this.responding.set(key, {
      from, peerId: secret?.peerId, pairId, expectedMac: macOf(keys.mac, 'A'), keys: { ab: keys.ab, ba: keys.ba }, timer,
    })
    if (secret === undefined) this.options.failed(from)
    this.options.send(from, Buffer.concat([Buffer.from([Kind.hs2]), sessionId, ephB, macOf(keys.mac, 'B')]))
  }

  private hs2(from: string, key: string, rest: Buffer): void {
    const pending = this.initiating.get(key)
    if (pending?.to !== from || rest.length < KEY_BYTES * 2) return
    clearTimeout(pending.timer)
    this.initiating.delete(key)
    const ephB = rest.subarray(0, KEY_BYTES)
    const macB = rest.subarray(KEY_BYTES, KEY_BYTES * 2)
    const sessionId = Buffer.from(key, 'hex')
    let shared: Buffer
    try {
      shared = diffieHellman({ privateKey: pending.privateKey, publicKey: importPublicKey(Buffer.from(ephB)) })
    } catch {
      pending.reject(new ChannelError('unauthorized'))
      return
    }
    const keys = deriveKeys(shared, pending.psk, transcriptOf(sessionId, pending.pairId, pending.publicKey, Buffer.from(ephB)))
    if (!equal(macOf(keys.mac, 'B'), Buffer.from(macB))) {
      pending.reject(new ChannelError('unauthorized'))
      return
    }
    const channel = new Channel(sessionId, from, pending.pairId, keys.ab, keys.ba, this.options.send)
    this.register(channel)
    this.options.send(from, Buffer.concat([Buffer.from([Kind.hs3]), sessionId, macOf(keys.mac, 'A')]))
    pending.resolve(channel)
  }

  private hs3(from: string, key: string, rest: Buffer): void {
    const pending = this.responding.get(key)
    if (pending?.from !== from || rest.length < KEY_BYTES) return
    clearTimeout(pending.timer)
    this.responding.delete(key)
    if (pending.peerId === undefined || !equal(pending.expectedMac, Buffer.from(rest.subarray(0, KEY_BYTES)))) {
      this.options.failed(from)
      return
    }
    const channel = new Channel(Buffer.from(key, 'hex'), from, pending.pairId, pending.keys.ba, pending.keys.ab, this.options.send)
    this.register(channel, pending.peerId)
    this.options.accepted(channel, pending.peerId)
  }
}
