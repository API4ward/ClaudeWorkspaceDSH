import { describe, expect, it } from 'vitest'
import type { ClientSessionContext, InputTriggerPick } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { createCalcMentionSource } from '../src/client/mention-source.ts'

const source = createCalcMentionSource({ label: () => '计算器', description: () => 'attach the state' })
const session = {} as ClientSessionContext
const ask = (query: string) => source.candidates(session, {
  query, drilled: false, position: { start: 0, end: query.length + 1 } as never, signal: new AbortController().signal,
})

describe('@calc picker row', () => {
  it('lists the row for an empty query, the English name prefix, and the localized label', async () => {
    for (const query of ['', 'ca', 'CALC', '计']) {
      expect((await ask(query)).map(row => row.name)).toEqual(['calc'])
    }
    expect(await ask('file')).toEqual([])
  })

  it('replaces the typed token with the mention the Host matches', async () => {
    const [candidate] = await ask('c')
    expect(source.onPick({ candidate } as InputTriggerPick)).toEqual({ text: '@calc ' })
    expect(source.onPick({ candidate: { name: 'other' } } as InputTriggerPick)).toBeUndefined()
  })
})
