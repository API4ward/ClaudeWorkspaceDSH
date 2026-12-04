// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc/client'
import type { CalcEdit, CalcState } from '../src/client/source.ts'
import { CalcIcon } from '../src/client/CalcIcon.tsx'
import { CalcPage, type CalcPageProps } from '../src/client/CalcPage.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

const snapshot: CalcSnapshot = {
  expression: '12+3*4', result: 24, revision: 5, updatedAt: '2026-12-03T06:00:00.000Z', updatedBy: 'user',
  history: [{ expression: '6/3', result: 2, at: '2026-12-03T05:00:00.000Z' }],
}

/** The hooks every slot occupant receives from the client runtime. */
function standardProps() {
  return {
    useSessions: <T,>(select: (state: never) => T): T => select(undefined as never),
    useWorkspaces: <T,>(select: (state: never) => T): T => select(undefined as never),
    usePanelInfo: <T,>(select: (state: { activePanelId: null }) => T): T => select({ activePanelId: null }),
    useSessionStatus: <T,>(select: (state: Map<never, never>) => T): T => select(new Map<never, never>()),
    useSessionRetainInfo: () => undefined,
    useResource: () => { throw new Error('The calculator page loads no document resources') },
    ...allowAllAccess,
  }
}

function setup(state: CalcState = { status: 'ready', snapshot }, t = makeTranslate(en)) {
  const calc = createSnapshotStore<CalcState>(state)
  const failure = createSnapshotStore<string | null>(null)
  const changes: CalcEdit[] = []
  const actions = {
    // Runs each edit against the shown state at once, as the queue does when nothing is pending.
    edit: vi.fn<CalcPageProps['edit']>((update) => {
      const shown = calc.getSnapshot().snapshot
      if (shown !== undefined) changes.push(update(shown))
      return Promise.resolve(true)
    }),
    clearHistory: vi.fn<CalcPageProps['clearHistory']>(async () => true),
  }
  const props = {
    t, useCalc: bindSnapshotSelector(calc), useFailure: bindSnapshotSelector(failure), ...standardProps(), ...actions,
  } as CalcPageProps
  render(<CalcPage {...props} />)
  return { calc, failure, actions, changes }
}

describe('calculator page', () => {
  it('shows the expression with operator symbols, the result, and the history', () => {
    setup()
    expect(screen.getByTestId('calc-expression').textContent).toBe('12+3×4')
    expect(screen.getByTestId('calc-result').textContent).toBe('= 24')
    expect(screen.getByTitle(en.restore).textContent).toBe('6÷3= 2')
  })

  it('sends each key press, commits on equals, and accepts the keyboard', () => {
    const { changes } = setup()
    fireEvent.click(screen.getByRole('button', { name: en['key.add'] }))
    expect(changes.at(-1)).toEqual({ expression: '12+3*4+', commit: false })
    fireEvent.click(screen.getByRole('button', { name: en['key.equals'] }))
    expect(changes.at(-1)).toEqual({ expression: '12+3*4', commit: true })
    fireEvent.click(screen.getByRole('button', { name: '7' }))
    expect(changes.at(-1)).toEqual({ expression: '7', commit: false })
    fireEvent.keyDown(screen.getByLabelText(en.nav), { key: 'Backspace' })
    expect(changes.at(-1)).toEqual({ expression: '12+3*', commit: false })
    fireEvent.keyDown(screen.getByLabelText(en.nav), { key: 'a' })
    fireEvent.keyDown(screen.getByLabelText(en.nav), { key: '1', metaKey: true })
    expect(changes).toHaveLength(4)
  })

  it('continues an expression the agent set after the last equals instead of starting over', () => {
    const { calc, changes } = setup()
    fireEvent.click(screen.getByRole('button', { name: en['key.equals'] }))
    act(() => { calc.set({ status: 'ready', snapshot: { ...snapshot, expression: '2*', revision: 6, updatedBy: 'agent' } }) })
    fireEvent.click(screen.getByRole('button', { name: '7' }))
    expect(changes.at(-1)).toEqual({ expression: '2*7', commit: false })
  })

  it('restores a history entry and clears the history', () => {
    const { actions, changes } = setup()
    fireEvent.click(screen.getByTitle(en.restore))
    expect(changes.at(-1)).toEqual({ expression: '6/3', commit: false })
    fireEvent.click(screen.getByRole('button', { name: en.clearHistory }))
    expect(actions.clearHistory).toHaveBeenCalledTimes(1)
  })

  it('shows errors, the agent as author, loading, stream loss, and refusals', () => {
    const { calc, failure } = setup({ status: 'loading' })
    expect(screen.getByText(en.loading)).toBeTruthy()
    act(() => {
      calc.set({ status: 'failed', snapshot: { expression: '1/0', error: { code: 'division-by-zero', message: 'Division by zero.' }, updatedBy: 'agent', history: [], revision: 3 } })
    })
    expect(screen.getByText(en.streamFailed)).toBeTruthy()
    expect(screen.getByTestId('calc-result').textContent).toBe(en['error.division-by-zero'])
    expect(screen.getByText(en.byAgent)).toBeTruthy()
    expect(screen.getByText(en.historyEmpty)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.clearHistory })).toHaveProperty('disabled', true)
    act(() => { failure.set('too long') })
    expect(screen.getByRole('alert').textContent).toBe(makeTranslate(en)('refused', { detail: 'too long' }))
  })

  it('shows 0 for an empty calculator and nothing as its result', () => {
    const { changes } = setup({ status: 'ready', snapshot: { expression: '', history: [], revision: 0 } })
    expect(screen.getByTestId('calc-expression').textContent).toBe('0')
    expect(screen.getByTestId('calc-result').textContent).toBe('\u00a0')
    fireEvent.click(screen.getByRole('button', { name: '5' }))
    expect(changes.at(-1)).toEqual({ expression: '5', commit: false })
  })

  it('draws the panel icon', () => {
    const { container } = render(<CalcIcon {...standardProps()} size={18} active={false} />)
    expect(container.querySelector('svg')).not.toBeNull()
  })
})

describe('dictionaries', () => {
  it('give every language the same keys and placeholders as the Chinese source', () => {
    const placeholders = (value: string): string[] => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]!).sort()
    for (const dictionary of [en]) {
      expect(Object.keys(dictionary).sort()).toEqual(Object.keys(zh).sort())
      for (const [key, value] of Object.entries(zh)) {
        expect(placeholders((dictionary as Record<string, string>)[key]!), key).toEqual(placeholders(value))
      }
    }
  })

  it('renders the page in Chinese', () => {
    setup(undefined, makeTranslate(zh))
    expect(screen.getByRole('button', { name: zh['key.equals'] })).toBeTruthy()
  })
})
