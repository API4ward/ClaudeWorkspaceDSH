/**
 * Arithmetic evaluator for the calculator: `+ - * /`, unary signs, parentheses,
 * and decimals with an optional exponent (`1e-7`, which results can print as), by
 * recursive descent. Never runs the input as code. `×` and `÷` are accepted as `*` and `/`.
 * Parentheses nest at most {@link MAX_DEPTH} deep, so no input can exhaust the call stack.
 */
import type { CalcEvaluation } from './types.ts'

/** Deepest parenthesis nesting the parser accepts; a stack-safety invariant, not a tunable. */
const MAX_DEPTH = 100

/** A syntax error at one character offset. */
class SyntaxFault extends Error {
  constructor(message: string, readonly position: number) {
    super(message)
  }
}

/** Division by zero inside the expression. */
class DivisionFault extends Error {}

/**
 * Evaluate one expression.
 * @param expression - the expression as entered.
 * @param precision - significant digits the result is rounded to, which removes binary floating-point tails.
 * @returns the expression with its value or the reason it has none.
 */
export function evaluate(expression: string, precision: number): CalcEvaluation {
  if (expression.trim() === '') return { expression }
  try {
    const value = new Parser(expression).parse()
    if (!Number.isFinite(value)) return { expression, error: { code: 'not-finite', message: 'The result is too large to show.' } }
    return { expression, result: Number(value.toPrecision(precision)) }
  } catch (error: unknown) {
    if (error instanceof SyntaxFault) return { expression, error: { code: 'syntax', message: error.message, position: error.position } }
    /* v8 ignore next -- the parser throws only these two faults; anything else is a defect to surface. */
    if (!(error instanceof DivisionFault)) throw error
    return { expression, error: { code: 'division-by-zero', message: 'Division by zero.' } }
  }
}

class Parser {
  private at = 0
  private depth = 0
  /** A decimal number with an optional exponent, matched at `at`. */
  private readonly number = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y

  constructor(private readonly text: string) {}

  parse(): number {
    const value = this.sum()
    this.space()
    if (this.at < this.text.length) throw new SyntaxFault(`Unexpected "${this.text[this.at]}" at position ${this.at + 1}.`, this.at)
    return value
  }

  private sum(): number {
    let value = this.product()
    for (;;) {
      const op = this.peek()
      if (op !== '+' && op !== '-') return value
      this.at++
      const right = this.product()
      value = op === '+' ? value + right : value - right
    }
  }

  private product(): number {
    let value = this.unary()
    for (;;) {
      const op = this.peek()
      if (op !== '*' && op !== '/' && op !== '×' && op !== '÷') return value
      this.at++
      const right = this.unary()
      if (op === '*' || op === '×') {
        value *= right
      } else {
        if (right === 0) throw new DivisionFault()
        value /= right
      }
    }
  }

  /** Leading signs, read in a loop so a long run of them cannot deepen the stack. */
  private unary(): number {
    let negative = false
    for (let op = this.peek(); op === '-' || op === '+'; op = this.peek()) {
      this.at++
      if (op === '-') negative = !negative
    }
    const value = this.primary()
    return negative ? -value : value
  }

  private primary(): number {
    const next = this.peek()
    if (next === '(') {
      if (this.depth === MAX_DEPTH) throw new SyntaxFault(`Parentheses nest deeper than ${MAX_DEPTH} levels at position ${this.at + 1}.`, this.at)
      this.at++
      this.depth++
      const value = this.sum()
      if (this.peek() !== ')') throw new SyntaxFault(`Missing ")" at position ${this.at + 1}.`, this.at)
      this.at++
      this.depth--
      return value
    }
    this.number.lastIndex = this.at
    const match = this.number.exec(this.text)
    if (match === null) {
      throw this.at >= this.text.length
        ? new SyntaxFault('The expression ends too early.', this.at)
        : new SyntaxFault(`Unexpected "${this.text[this.at]}" at position ${this.at + 1}.`, this.at)
    }
    this.at += match[0].length
    return Number(match[0])
  }

  /** Skip spaces and return the next character without consuming it. */
  private peek(): string | undefined {
    this.space()
    return this.text[this.at]
  }

  private space(): void {
    while (/\s/.test(this.text.charAt(this.at))) this.at++
  }
}
