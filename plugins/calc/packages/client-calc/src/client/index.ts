/**
 * Browser entry of the calculator page: mounts the Host `calc` Remote, follows
 * its `watch` stream, and registers the main-panel page, its sidebar entry,
 * and the composer `@calc` picker row.
 */
import type { Context } from '@deepseek-ai/cordis'
import calcRemote from '@deepseek-ai/dsh-calc/remote'
import type {} from '@deepseek-ai/dsh-calc/remote'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { NS, zh, en } from './locales.ts'
import { createCalcMentionSource } from './mention-source.ts'
import { CalcSource } from './source.ts'
import type { CalcInjected } from './source.ts'
import { CalcIcon } from './CalcIcon.tsx'
import { CalcPage } from './CalcPage.tsx'

/** Services the page needs before it can mount its Remote and register its seats. */
export const inject = ['remote', 'slots', 'locale']

const PANEL_ID = 'calc' as MainPanelId

function registerUi(ctx: Context): () => Promise<void> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'calc: dictionaries')
  const source = new CalcSource({
    remote: ctx.remote.calc,
    watch: carrierFailed => ctx.remote.$stream<CalcSnapshot>({
      name: 'Calc',
      open: signal => ctx.remote.calc.watch(signal),
      ended: () => new Error('Calculator stream ended'),
      carrierFailed,
    }),
    warn: (error) => { ctx.logger.warn('calculator stream failed; reload the page to reconnect: %s', error) },
  })
  const injected: CalcInjected = { hooks: { calc: source.state, failure: source.failure }, ...source.actions }
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS, inject: () => injected,
  }, CalcPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS, label: () => t('nav'),
  }, CalcIcon))
  ctx.inject(['inputTriggers'], (scope) => {
    const mention = createCalcMentionSource({ label: () => t('mention.label'), description: () => t('mention.description') })
    scope.effect(() => scope.inputTriggers.registerSource(mention), 'calc: @calc picker row')
  })
  return () => source.dispose()
}

/**
 * Activate the calculator page.
 * @param ctx - Client runtime.
 * @returns disposer of the UI and the Remote contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(calcRemote)
  const ui = ctx.inject(['remote.calc'], registerUi)
  try { await ui } catch (error) { await ui.dispose(); await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
