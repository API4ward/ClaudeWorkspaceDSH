/**
 * Relay wire frames. A client sends `DATA(to, payload)`; the relay delivers
 * `DATA(from, payload)` to the addressed client, or answers `GONE(to)` when no
 * such client is connected. The payload is opaque to the relay.
 *
 * Layout: `[type: u8][address length: u8][address: utf8][payload]`.
 */

/** WebSocket path of the relay. */
export const RELAY_PATH = '/aio-relay/v1'
/** Header naming the address a client registers. */
export const ADDRESS_HEADER = 'x-aio-address'
/** Largest frame the relay forwards, in bytes. */
export const MAX_FRAME_BYTES = 1024 * 1024

/** Frame types. */
export const FrameType = {
  /** Payload for, or from, another client. */
  data: 1,
  /** The addressed client is not connected. */
  gone: 2,
} as const

/** One frame type. */
export type FrameType = typeof FrameType[keyof typeof FrameType]

/** A decoded frame. */
export interface Frame {
  readonly type: FrameType
  /** Destination when a client sends, source when the relay delivers. */
  readonly address: string
  readonly payload: Buffer
}

const ADDRESS_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Whether a value can be a relay address.
 * @param value - candidate address.
 * @returns true for 1–64 characters of `[A-Za-z0-9_-]`.
 */
export function isRelayAddress(value: string): boolean {
  return ADDRESS_PATTERN.test(value)
}

/**
 * Encode a frame.
 * @param type - frame type.
 * @param address - destination or source address.
 * @param payload - opaque payload.
 * @returns the wire bytes.
 */
export function encodeFrame(type: FrameType, address: string, payload: Uint8Array = new Uint8Array(0)): Buffer {
  const name = Buffer.from(address, 'utf8')
  if (!isRelayAddress(address)) throw new TypeError(`invalid relay address "${address}"`)
  const head = Buffer.from([type, name.length])
  return Buffer.concat([head, name, payload])
}

/**
 * Decode a frame.
 * @param bytes - wire bytes.
 * @returns the frame, or undefined when the bytes are malformed.
 */
export function decodeFrame(bytes: Buffer): Frame | undefined {
  if (bytes.length < 2) return undefined
  const type = bytes[0]
  const length = bytes[1] ?? 0
  if (type !== FrameType.data && type !== FrameType.gone) return undefined
  if (bytes.length < 2 + length) return undefined
  const address = bytes.subarray(2, 2 + length).toString('utf8')
  if (!isRelayAddress(address)) return undefined
  return { type, address, payload: bytes.subarray(2 + length) }
}
