/**
 * Browser entry of the All-in-one page: mounts the Host `aio` Remote and
 * registers the main-panel page and its sidebar entry.
 */
import type { Context } from '@deepseek-ai/cordis'
import aioRemote from '@deepseek-ai/dsh-aio/remote'
import type {} from '@deepseek-ai/dsh-aio/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { NS, zh, en } from './locales.ts'
import { AioSource } from './source.ts'
import type { AioInjected } from './source.ts'
import { AioIcon } from './AioIcon.tsx'
import { AioPage } from './AioPage.tsx'

/** Services the page needs before it can mount its Remote and register its seats. */
export const inject = ['remote', 'slots', 'locale']

const PANEL_ID = 'aio' as MainPanelId

function registerUi(ctx: Context): () => void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'aio: dictionaries')
  const remote = ctx.remote.aio
  const source = new AioSource({
    snapshot: () => remote.snapshot(),
    refresh: () => remote.refresh(),
    addMachine: (code, name) => remote.addMachine(code, name),
    removeMachine: machineId => remote.removeMachine(machineId),
    issuePairing: name => remote.issuePairing(name),
    revokePeer: peerId => remote.revokePeer(peerId),
    setHomeRelay: (url, key) => remote.setHomeRelay(url, key),
    relayServerKey: () => remote.relayServerKey(),
  })
  const injected: AioInjected = { hooks: { aio: source.state }, ...source.actions }
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS, inject: () => injected,
  }, AioPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS, label: () => t('nav'),
  }, AioIcon))
  void source.actions.reload()
  return () => { source.dispose() }
}

/**
 * Activate the All-in-one page.
 * @param ctx - Client runtime.
 * @returns disposer of the UI and the Remote contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(aioRemote)
  const ui = ctx.inject(['remote.aio'], registerUi)
  try { await ui } catch (error) { await ui.dispose(); await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
