/** Main-panel page of __TITLE_EN__. */
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { NS } from './locales.ts'
import type { __PASCAL__Injected } from './source.ts'
import css from './__PASCAL__Page.module.css'

/** Props of the page: the main-panel runtime, the dictionary, and the injected state and actions. */
export type __PASCAL__PageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<__PASCAL__Injected>

/**
 * Render the Host state.
 * @param props - injected state, actions, and the dictionary.
 * @returns the page.
 */
export function __PASCAL__Page({ t, use__PASCAL__, reload }: __PASCAL__PageProps): ReactNode {
  const state = use__PASCAL__(current => current)
  return (
    <div className={css.page}>
      <div className={css.head}>
        <h2>{t('nav')}</h2>
        <Button variant="outline" size="sm" onClick={() => { void reload() }}>{t('reload')}</Button>
      </div>
      {state.status === 'loading' && <p className={css.muted} role="status">{t('loading')}</p>}
      {state.status === 'failed' && <p className={css.muted} role="alert">{t('failed', { detail: state.error ?? '' })}</p>}
      {state.snapshot !== undefined && <p>{t('updated', { time: state.snapshot.updatedAt ?? '—' })}</p>}
    </div>
  )
}
