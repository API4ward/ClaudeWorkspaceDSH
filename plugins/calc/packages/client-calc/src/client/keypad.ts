/** What one calculator key does to the expression. Pure, so the page and the keyboard share it. */

/** A key of the calculator pad. */
export type CalcKeyId =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.'
  | '+' | '-' | '*' | '/' | '(' | ')'
  | 'negate' | 'percent' | 'back' | 'clear' | 'equals'

/** The pad's view of the calculator before a key. */
export interface PadState {
  readonly expression: string
  /** Value of the expression, when it has one. */
  readonly result?: number | undefined
  /** The last key was `=`: a digit starts over, an operator continues from the result. */
  readonly evaluated: boolean
}

/** The expression after a key, and whether it is an `=` that records history. */
export interface PadChange {
  readonly expression: string
  readonly commit: boolean
}

const OPERATORS = new Set(['+', '-', '*', '/'])

/**
 * Apply one key.
 * @param state - the calculator before the key.
 * @param key - the key pressed.
 * @returns the new expression and whether to record it in the history.
 */
export function press(state: PadState, key: CalcKeyId): PadChange {
  const { expression, result, evaluated } = state
  const fromResult = evaluated && result !== undefined ? String(result) : undefined
  switch (key) {
    case 'clear': return { expression: '', commit: false }
    case 'back': return { expression: expression.slice(0, -1), commit: false }
    case 'equals': return { expression, commit: true }
    case 'negate': {
      const base = fromResult ?? expression
      if (base === '') return { expression: '-', commit: false }
      if (base === '-') return { expression: '', commit: false }
      const inner = base.startsWith('-(') && base.endsWith(')') ? base.slice(2, -1) : undefined
      if (inner !== undefined && balanced(inner)) return { expression: inner, commit: false }
      return { expression: /^\d+\.?\d*$/.test(base) ? `-${base}` : /^-\d+\.?\d*$/.test(base) ? base.slice(1) : `-(${base})`, commit: false }
    }
    case 'percent': {
      const base = fromResult ?? expression
      return { expression: base === '' ? '' : `(${base})/100`, commit: false }
    }
    case '+': case '-': case '*': case '/': {
      const base = fromResult ?? expression
      if (base === '') return { expression: key === '-' ? '-' : '', commit: false }
      if (OPERATORS.has(base.slice(-1)) && base !== '-') return { expression: base.slice(0, -1) + key, commit: false }
      return { expression: base + key, commit: false }
    }
    default:
      // Digits, the decimal point, and parentheses: a fresh entry after `=` starts over.
      return { expression: evaluated ? key : expression + key, commit: false }
  }
}

/** Whether every parenthesis in `text` closes in order, so `-(…)` wraps all of it. */
function balanced(text: string): boolean {
  let open = 0
  for (const char of text) {
    open += char === '(' ? 1 : char === ')' ? -1 : 0
    if (open < 0) return false
  }
  return open === 0
}

/**
 * Map a keyboard key to a pad key.
 * @param key - `KeyboardEvent.key`.
 * @returns the pad key, or `undefined` when the key is not one.
 */
export function keyOf(key: string): CalcKeyId | undefined {
  if (/^[0-9.+\-*/()]$/.test(key)) return key as CalcKeyId
  switch (key) {
    case 'x': case 'X': case '×': return '*'
    case '÷': return '/'
    case '%': return 'percent'
    case 'Enter': case '=': return 'equals'
    case 'Backspace': return 'back'
    case 'Escape': case 'Delete': return 'clear'
    default: return undefined
  }
}

/**
 * Display form of an expression: `*` and `/` as `×` and `÷`, `-` as the minus sign.
 * @param expression - stored expression.
 * @returns the text the display shows.
 */
export function pretty(expression: string): string {
  return expression.replaceAll('*', '×').replaceAll('/', '÷').replaceAll('-', '−')
}
