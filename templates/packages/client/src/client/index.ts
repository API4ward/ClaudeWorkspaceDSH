/**
 * Browser entry of the __TITLE_EN__ page: mounts the Host `__CAMEL__` Remote,
 * reads its snapshot, and registers the main-panel page and its sidebar entry.
 * TODO: follow a `watch` stream instead of one read once the Host has one (see docs/dsh/testing-and-quality.md).
 */
import type { Context } from '@deepseek-ai/cordis'
import __CAMEL__Remote from '__PKG_HOST__/remote'
import type {} from '__PKG_HOST__/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { NS, zh, en, ja, es, fr, de, ru, pt } from './locales.ts'
import { __PASCAL__Source } from './source.ts'
import type { __PASCAL__Injected } from './source.ts'
import { __PASCAL__Icon } from './__PASCAL__Icon.tsx'
import { __PASCAL__Page } from './__PASCAL__Page.tsx'

/** Services the page needs before it can mount its Remote and register its seats. */
export const inject = ['remote', 'slots', 'locale']

const PANEL_ID = '__NAME__' as MainPanelId

function registerUi(ctx: Context): () => void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), '__NAME__: dictionaries')
  const source = new __PASCAL__Source(() => ctx.remote.__CAMEL__.snapshot())
  const injected: __PASCAL__Injected = { hooks: { __CAMEL__: source.state }, reload: () => source.load() }
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS, inject: () => injected,
  }, __PASCAL__Page))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS, label: () => t('nav'),
  }, __PASCAL__Icon))
  void source.load()
  return () => { source.dispose() }
}

/**
 * Activate the __TITLE_EN__ page.
 * @param ctx - Client runtime.
 * @returns disposer of the UI and the Remote contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(__CAMEL__Remote)
  const ui = ctx.inject(['remote.__CAMEL__'], registerUi)
  try { await ui } catch (error) { await ui.dispose(); await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
