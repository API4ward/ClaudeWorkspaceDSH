/** Durable calculator state: the expression and the evaluated history. Results are recomputed, never stored. */
import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { CalcActor, CalcHistoryEntry } from './types.ts'

/** Stored state of the calculator. */
export interface CalcState {
  readonly expression: string
  /** Number of stored changes; orders snapshots for the page. */
  readonly revision: number
  readonly updatedAt?: string
  readonly updatedBy?: CalcActor
  /** Newest first. */
  readonly history: readonly CalcHistoryEntry[]
}

const historySchema: z.ZodType<CalcHistoryEntry> = z.object({
  expression: z.string(),
  result: z.number(),
  at: z.iso.datetime({ precision: 3 }),
}).strict()

const stateSchema: z.ZodType<CalcState> = z.object({
  expression: z.string(),
  revision: z.number().int().min(0),
  updatedAt: z.iso.datetime({ precision: 3 }).exactOptional(),
  updatedBy: z.enum(['user', 'agent']).exactOptional(),
  history: z.array(historySchema).readonly(),
}).strict()

/** The `calc` storage domain: one global record. */
export const calcDomain = defineDomain({
  name: 'calc',
  version: 1,
  global: { schema: stateSchema, initial: { expression: '', revision: 0, history: [] } satisfies CalcState },
  tables: {},
})
