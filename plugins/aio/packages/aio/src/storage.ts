/**
 * Durable state of the All-in-one service: this machine's address, how it is reached,
 * the machines it connects to, and the peers allowed to connect.
 */
import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'

/** A remote machine as stored; its token and relay key live in the credential store, never here. */
export interface StoredMachine {
  readonly id: string
  readonly name: string
  /** Relay WebSocket URL it is reached through. */
  readonly relayUrl: string
  /** Its address on that relay. */
  readonly address: string
  /** The pairing it issued to this machine. */
  readonly pairId: string
  /** Last four characters of the token, for display. */
  readonly tokenHint: string
  readonly addedAt: string
}

/** A peer allowed to connect; only the SHA-256 of its token is kept. */
export interface StoredPeer {
  readonly id: string
  readonly name: string
  /** Lowercase hex SHA-256 of the token. */
  readonly tokenSha256: string
  readonly createdAt: string
}

/** Stored state of the service. */
export interface AioState {
  /** This machine's address on every relay; generated once. Empty until the first start. */
  readonly address: string
  /** External relay this machine is reachable through; empty when none (or when it runs its own). */
  readonly homeRelayUrl: string
  readonly machines: readonly StoredMachine[]
  readonly peers: readonly StoredPeer[]
}

const machineSchema: z.ZodType<StoredMachine> = z.object({
  id: z.string(),
  name: z.string(),
  relayUrl: z.string(),
  address: z.string(),
  pairId: z.string(),
  tokenHint: z.string(),
  addedAt: z.string(),
}).strict()

const peerSchema: z.ZodType<StoredPeer> = z.object({
  id: z.string(),
  name: z.string(),
  tokenSha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
}).strict()

const stateSchema: z.ZodType<AioState> = z.object({
  address: z.string(),
  homeRelayUrl: z.string(),
  machines: z.array(machineSchema).readonly(),
  peers: z.array(peerSchema).readonly(),
}).strict()

/** The `aio` storage domain: one global record. */
export const aioDomain = defineDomain({
  name: 'aio',
  version: 1,
  global: { schema: stateSchema, initial: { address: '', homeRelayUrl: '', machines: [], peers: [] } satisfies AioState },
  tables: {},
})
