import { describe, expect, it } from 'vitest'
import { keyOf, press, pretty } from '../src/client/keypad.ts'

const at = (expression: string, evaluated = false, result?: number) => (
  { expression, evaluated, ...result === undefined ? {} : { result } }
)

describe('keypad', () => {
  it('appends digits and operators, replacing a trailing operator', () => {
    expect(press(at('12'), '3')).toEqual({ expression: '123', commit: false })
    expect(press(at('12'), '+')).toEqual({ expression: '12+', commit: false })
    expect(press(at('12+'), '*')).toEqual({ expression: '12*', commit: false })
    expect(press(at(''), '-')).toEqual({ expression: '-', commit: false })
    expect(press(at(''), '*')).toEqual({ expression: '', commit: false })
  })

  it('commits on equals, then starts over on a digit and continues from the result on an operator', () => {
    expect(press(at('2+3'), 'equals')).toEqual({ expression: '2+3', commit: true })
    expect(press(at('2+3', true, 5), '7').expression).toBe('7')
    expect(press(at('2+3', true, 5), '*').expression).toBe('5*')
  })

  it('negates, takes a percent, deletes, and clears', () => {
    expect(press(at('12'), 'negate').expression).toBe('-12')
    expect(press(at('-12'), 'negate').expression).toBe('12')
    expect(press(at('1+2'), 'negate').expression).toBe('-(1+2)')
    expect(press(at('-(1+2)'), 'negate').expression).toBe('1+2')
    expect(press(at('2+3', true, 5), 'negate').expression).toBe('-5')
    expect(press(at('50'), 'percent').expression).toBe('(50)/100')
    expect(press(at('123'), 'back').expression).toBe('12')
    expect(press(at('123'), 'clear').expression).toBe('')
    expect(press(at(''), 'negate').expression).toBe('-')
    expect(press(at('-'), 'negate').expression).toBe('')
    expect(press(at('-(1)+(2)'), 'negate').expression).toBe('-(-(1)+(2))')
    expect(press(at('-(1+2'), 'negate').expression).toBe('-(-(1+2)')
    expect(press(at('-((1+2)*3)'), 'negate').expression).toBe('(1+2)*3')
    expect(press(at(''), 'percent').expression).toBe('')
  })

  it('maps keyboard keys and shows operators as symbols', () => {
    expect(['7', '*', 'x', '÷', 'Enter', 'Backspace', 'Escape', '%', 'a'].map(keyOf))
      .toEqual(['7', '*', '*', '/', 'equals', 'back', 'clear', 'percent', undefined])
    expect(pretty('-(1*2)/3-4')).toBe('−(1×2)÷3−4')
  })
})
