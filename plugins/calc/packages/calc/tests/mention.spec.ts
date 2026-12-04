import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { renderCalc, withCalcContext } from '../src/mention.ts'

const say = (text: string, kind: 'user' | 'calc' = 'user') => kind === 'user'
  ? createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  : createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'calc' } })

describe('withCalcContext', () => {
  it('inserts the snapshot only after user messages that mention @calc', () => {
    const context = say('snapshot', 'calc')
    const first = say('first')
    const second = say('then @calc')
    const echoed = say('@calc', 'calc')
    expect(withCalcContext([first, second, echoed], context)).toEqual([first, second, context, echoed])
  })
})

describe('renderCalc', () => {
  it('cuts an expression longer than the limit', () => {
    expect(renderCalc({ expression: '1234567890', result: 1234567890, history: [], revision: 1 }, 4).split('\n')[1]).toBe('Expression: 1234…')
  })
})
