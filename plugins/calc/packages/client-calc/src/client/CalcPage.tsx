/** Main-panel page of the calculator: display, keypad, and history. */
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc/client'
import { keyOf, press, pretty, type CalcKeyId } from './keypad.ts'
import type { CalcKey, NS } from './locales.ts'
import type { CalcInjected } from './source.ts'
import css from './CalcPage.module.css'

/** Props of the page: the main-panel runtime, the dictionary, and the injected state and actions. */
export type CalcPageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<CalcInjected>

/** One pad button: its key, face, and accessible name key. */
interface Pad {
  readonly key: CalcKeyId
  readonly face: string
  readonly label?: CalcKey
  readonly tone?: 'op' | 'fn' | 'eq'
}

const PADS: readonly Pad[] = [
  { key: 'clear', face: 'C', label: 'key.clear', tone: 'fn' },
  { key: '(', face: '(', tone: 'fn' },
  { key: ')', face: ')', tone: 'fn' },
  { key: '/', face: '÷', label: 'key.divide', tone: 'op' },
  { key: '7', face: '7' }, { key: '8', face: '8' }, { key: '9', face: '9' },
  { key: '*', face: '×', label: 'key.multiply', tone: 'op' },
  { key: '4', face: '4' }, { key: '5', face: '5' }, { key: '6', face: '6' },
  { key: '-', face: '−', label: 'key.subtract', tone: 'op' },
  { key: '1', face: '1' }, { key: '2', face: '2' }, { key: '3', face: '3' },
  { key: '+', face: '+', label: 'key.add', tone: 'op' },
  { key: 'negate', face: '±', label: 'key.negate', tone: 'fn' },
  { key: '0', face: '0' },
  { key: '.', face: '.', label: 'key.point' },
  { key: 'equals', face: '=', label: 'key.equals', tone: 'eq' },
  { key: 'percent', face: '%', label: 'key.percent', tone: 'fn' },
  { key: 'back', face: '⌫', label: 'key.back', tone: 'fn' },
]

/**
 * Render the calculator and send each key to the Host.
 * @param props - injected state, actions, and the dictionary.
 * @returns the page.
 */
export function CalcPage(props: CalcPageProps): ReactNode {
  const { t, useCalc, useFailure, edit, clearHistory } = props
  const state = useCalc(current => current)
  const failure = useFailure(current => current)
  const snapshot = state.snapshot
  // The expression the last `=` (or history pick) left; read and written in queue order, so a render never resets it.
  // A different shown expression, such as an agent's, is not an evaluated result.
  const evaluated = useRef<string | null>(null)

  const apply = (key: CalcKeyId): void => {
    void edit((shown) => {
      const change = press({ expression: shown.expression, result: shown.result, evaluated: evaluated.current === shown.expression }, key)
      evaluated.current = change.commit ? change.expression : null
      return change
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const key = keyOf(event.key)
    if (key === undefined) return
    event.preventDefault()
    apply(key)
  }
  const restore = (expression: string): void => {
    void edit(() => {
      evaluated.current = expression
      return { expression, commit: false }
    })
  }

  return (
    <div className={css.page}>
      <div className={css.head}>
        <h2>{t('nav')}</h2>
      </div>
      <p className={css.muted}>{t('intro')}</p>
      {state.status === 'loading' && <p className={css.muted} role="status">{t('loading')}</p>}
      {state.status === 'failed' && <p className={css.muted} role="status">{t('streamFailed')}</p>}
      {failure !== null && <p className={css.failure} role="alert">{t('refused', { detail: failure })}</p>}
      {snapshot !== undefined && (
        <div className={css.body}>
          <div className={css.calculator} tabIndex={0} onKeyDown={onKeyDown} aria-label={t('nav')}>
            <Display t={t} snapshot={snapshot} />
            <div className={css.pad}>
              {PADS.map(pad => (
                <button
                  key={pad.key}
                  type="button"
                  className={`${css.key} ${pad.tone === undefined ? '' : css[pad.tone]}`}
                  aria-label={pad.label === undefined ? pad.face : t(pad.label)}
                  onClick={() => { apply(pad.key) }}
                >
                  {pad.face}
                </button>
              ))}
            </div>
          </div>
          <History
            {...props}
            snapshot={snapshot}
            onPick={restore}
            onClear={() => { void clearHistory() }}
          />
        </div>
      )}
    </div>
  )
}

function Display({ t, snapshot }: Pick<CalcPageProps, 't'> & { snapshot: CalcSnapshot }): ReactNode {
  return (
    <div className={css.display} aria-live="polite">
      <div className={css.expression} data-testid="calc-expression">{snapshot.expression === '' ? '0' : pretty(snapshot.expression)}</div>
      <div className={snapshot.error === undefined ? css.result : css.error} data-testid="calc-result">
        {snapshot.error !== undefined ? t(`error.${snapshot.error.code}`) : snapshot.result !== undefined ? `= ${snapshot.result}` : ' '}
      </div>
      {snapshot.updatedBy === 'agent' && <div className={css.muted}>{t('byAgent')}</div>}
    </div>
  )
}

function History({ t, snapshot, onPick, onClear }: Pick<CalcPageProps, 't'> & {
  snapshot: CalcSnapshot
  onPick: (expression: string) => void
  onClear: () => void
}): ReactNode {
  return (
    <section className={css.history}>
      <div className={css.head}>
        <h3>{t('history')}</h3>
        <Button variant="ghost" size="sm" disabled={snapshot.history.length === 0} onClick={onClear}>{t('clearHistory')}</Button>
      </div>
      {snapshot.history.length === 0
        ? <p className={css.muted}>{t('historyEmpty')}</p>
        : (
          <ul className={css.entries}>
            {snapshot.history.map(entry => (
              <li key={`${entry.at}-${entry.expression}`}>
                <button type="button" className={css.entry} title={t('restore')} onClick={() => { onPick(entry.expression) }}>
                  <span>{pretty(entry.expression)}</span>
                  <strong>= {entry.result}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}
