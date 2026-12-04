import { describe, expect, it } from 'vitest'
import { evaluate } from '../src/evaluate.ts'

const value = (expression: string) => evaluate(expression, 12)

describe('evaluate', () => {
  it('applies precedence, parentheses, unary signs, and decimals', () => {
    expect(value('12+3*4').result).toBe(24)
    expect(value('(1.5-0.5)/4').result).toBe(0.25)
    expect(value('-(2+3)*-2').result).toBe(10)
    expect(value(' 2 × 3 ÷ 4 ').result).toBe(1.5)
    expect(value('.5+1.').result).toBe(1.5)
    expect(value('10-4-3').result).toBe(3)
    expect(value('8/4/2').result).toBe(1)
    expect(value('+2--3').result).toBe(5)
    expect(value('1e-7+1E3').result).toBe(1000.0000001)
    expect(value(`${'-'.repeat(9999)}1`).result).toBe(-1)
  })

  it('rounds binary floating-point tails to the configured precision', () => {
    expect(value('0.1+0.2').result).toBe(0.3)
    expect(evaluate('2/3', 3).result).toBe(0.667)
    expect(value('-0*1').result).toBe(0)
  })

  it('leaves an empty expression without a value or error', () => {
    expect(value('  ')).toEqual({ expression: '  ' })
  })

  it('reports syntax errors with their position', () => {
    expect(value('1+*2').error).toMatchObject({ code: 'syntax', position: 2 })
    expect(value('(1+2').error).toMatchObject({ code: 'syntax', message: 'Missing ")" at position 5.' })
    expect(value('3+').error).toMatchObject({ code: 'syntax', message: 'The expression ends too early.' })
    expect(value('2)').error).toMatchObject({ code: 'syntax', position: 1 })
    expect(value('alert(1)').error?.code).toBe('syntax')
    expect(value('1e').error?.code).toBe('syntax')
    expect(value(`${'('.repeat(100)}1${')'.repeat(100)}`).result).toBe(1)
    expect(value(`${'('.repeat(4999)}1${')'.repeat(4999)}`).error).toMatchObject({ code: 'syntax', position: 100 })
  })

  it('reports division by zero and overflow', () => {
    expect(value('1/0').error?.code).toBe('division-by-zero')
    expect(value('1/(2-2)').error?.code).toBe('division-by-zero')
    expect(value(`${'9'.repeat(200)}*${'9'.repeat(200)}`).error?.code).toBe('not-finite')
  })
})
