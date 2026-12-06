/** Main-panel page of All-in-one: machines, their workspaces, each machine's web interface, and pairing. */
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { AioSnapshot, MachineView } from '@deepseek-ai/dsh-aio/client'
import type { AioKey, NS } from './locales.ts'
import type { AioInjected } from './source.ts'
import css from './AioPage.module.css'

/** Props of the page: the main-panel runtime, the dictionary, and the injected state and actions. */
export type AioPageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<AioInjected>

/** How often the page re-checks the machines while it is open. */
const RECHECK_MS = 20_000

/**
 * Address of a machine's web interface on this machine, relative to the app's base.
 * @param machineId - machine id.
 * @returns the URL.
 */
export function machineUrl(machineId: string): string {
  return new URL(`aio/m/${machineId}/`, document.baseURI).href
}

function when(iso: string | undefined): string {
  return iso === undefined ? '—' : new Date(iso).toLocaleString()
}

const STATUS_KEY: Record<MachineView['status'], AioKey> = {
  online: 'status.online',
  offline: 'status.offline',
  unknown: 'status.unknown',
  unauthorized: 'status.unauthorized',
  incompatible: 'status.incompatible',
}

/**
 * Render the All-in-one page.
 * @param props - injected state, actions, and the dictionary.
 * @returns the page.
 */
export function AioPage(props: AioPageProps): ReactNode {
  const { t, useAio, refresh } = props
  const state = useAio(current => current)
  const [viewing, setViewing] = useState<string | undefined>(undefined)

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => { void refresh() }, RECHECK_MS)
    return () => { clearInterval(timer) }
  }, [refresh])

  const snapshot = state.snapshot
  const machine = snapshot?.machines.find(m => m.id === viewing)
  if (machine !== undefined) {
    return (
      <div className={css.viewer}>
        <div className={css.viewerBar}>
          <Button variant="outline" size="sm" onClick={() => { setViewing(undefined) }}>{t('back')}</Button>
          <span className={css.viewerTitle}>{t('viewing', { name: machine.name })}</span>
          <a className={css.link} href={machineUrl(machine.id)} target="_blank" rel="noreferrer">{t('open-tab')}</a>
        </div>
        <iframe className={css.frame} title={t('viewing', { name: machine.name })} src={machineUrl(machine.id)} data-testid="aio-frame" />
      </div>
    )
  }

  return (
    <div className={css.page}>
      <div className={css.head}>
        <div>
          <h2>{t('nav')}</h2>
          {snapshot !== undefined && <p className={css.muted}>{t('this-machine', { name: snapshot.machineName })}</p>}
        </div>
        <Button variant="outline" size="sm" disabled={state.checking} onClick={() => { void refresh() }}>
          {state.checking ? t('checking') : t('refresh')}
        </Button>
      </div>
      {state.status === 'loading' && <p className={css.muted} role="status">{t('loading')}</p>}
      {state.status === 'failed' && <p className={css.failure} role="alert">{t('failed', { detail: state.error ?? '' })}</p>}
      {snapshot !== undefined && (
        <>
          <Machines {...props} snapshot={snapshot} open={setViewing} />
          <AddMachine {...props} />
          <Share {...props} snapshot={snapshot} />
        </>
      )}
    </div>
  )
}

type SectionProps = AioPageProps & { readonly snapshot: AioSnapshot }

function Machines({ t, snapshot, removeMachine, open }: SectionProps & { readonly open: (id: string) => void }): ReactNode {
  return (
    <section className={css.section} aria-labelledby="aio-machines">
      <h3 id="aio-machines">{t('machines')}</h3>
      {snapshot.machines.length === 0 && <p className={css.muted}>{t('machines.none')}</p>}
      <ul className={css.cards}>
        {snapshot.machines.map(machine => (
          <li key={machine.id} className={css.card} data-testid="aio-machine" data-status={machine.status}>
            <div className={css.cardHead}>
              <strong>{machine.name}</strong>
              <span className={css.status} data-status={machine.status}>{t(STATUS_KEY[machine.status])}</span>
            </div>
            <p className={css.muted}>
              {t('via-relay', { relay: machine.relay, hint: machine.tokenHint })}
              {machine.dshVersion !== undefined && ` · ${t('version', { version: machine.dshVersion })}`}
            </p>
            {machine.error !== undefined && machine.status !== 'online' && <p className={css.failure}>{machine.error}</p>}
            <h4>{t('workspaces')}</h4>
            {machine.workspaces.length === 0
              ? <p className={css.muted}>{t('workspaces.none')}</p>
              : (
                <ul className={css.workspaces}>
                  {machine.workspaces.map(w => (
                    <li key={w.id}>
                      <span className={css.workspaceTitle}>{w.title}</span>
                      <code className={css.path}>{w.path}</code>
                      <span className={css.muted}>{t('sessions', { count: String(w.sessionCount) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            <div className={css.actions}>
              {machine.status === 'online' && machine.webAvailable
                ? (
                  <>
                    <Button variant="primary" size="sm" onClick={() => { open(machine.id) }}>{t('open')}</Button>
                    <a className={css.link} href={machineUrl(machine.id)} target="_blank" rel="noreferrer">{t('open-tab')}</a>
                  </>
                )
                : machine.status === 'online' && <span className={css.muted}>{t('no-web')}</span>}
              <Button variant="ghost" size="sm" onClick={() => { void removeMachine(machine.id) }}>{t('remove')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function AddMachine({ t, addMachine }: AioPageProps): ReactNode {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    const failure = await addMachine(code, name)
    setBusy(false)
    setError(failure)
    if (failure === undefined) {
      setCode('')
      setName('')
    }
  }
  return (
    <section className={css.section} aria-labelledby="aio-add">
      <h3 id="aio-add">{t('add.title')}</h3>
      <div className={css.form}>
        <label className={css.field}>
          <span>{t('add.code')}</span>
          <Input type="password" autoComplete="off" spellCheck={false} value={code} onChange={(event) => { setCode(event.target.value) }} />
        </label>
        <label className={css.field}>
          <span>{t('add.name')}</span>
          <Input value={name} maxLength={80} onChange={(event) => { setName(event.target.value) }} />
        </label>
        <Button variant="primary" size="sm" disabled={busy || code.trim() === ''} onClick={() => { void submit() }}>
          {busy ? t('add.adding') : t('add.submit')}
        </Button>
      </div>
      {error !== undefined && <p className={css.failure} role="alert">{error}</p>}
    </section>
  )
}

function Share({ t, snapshot, issuePairing, revokePeer, setHomeRelay, relayServerKey }: SectionProps): ReactNode {
  const [peerName, setPeerName] = useState('')
  const [issued, setIssued] = useState<string | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [relayUrl, setRelayUrl] = useState('')
  const [relayKey, setRelayKey] = useState('')
  const [serverKey, setServerKey] = useState<string | undefined>(undefined)
  const { home, relayServer } = snapshot
  const issue = async (): Promise<void> => {
    setError(undefined)
    const result = await issuePairing(peerName)
    if ('error' in result) {
      setError(result.error)
      return
    }
    setIssued(result.code)
    setCopied(false)
    setPeerName('')
  }
  const saveRelay = async (url: string, key: string): Promise<void> => {
    setError(await setHomeRelay(url, key))
    setRelayKey('')
  }
  const showServerKey = async (): Promise<void> => {
    setError(undefined)
    const result = await relayServerKey()
    if ('error' in result) setError(result.error)
    else setServerKey(result.key)
  }
  const serverState = relayServer.listening
    ? t('relay.listening', { url: relayServer.url ?? '', clients: String(relayServer.clients) })
    : relayServer.error === undefined ? t('relay.stopped') : t('relay.error', { error: relayServer.error })
  return (
    <section className={css.section} aria-labelledby="aio-share">
      <h3 id="aio-share">{t('share.title')}</h3>
      <p className={css.warning}>{t('share.risk')}</p>
      <p>{home.mode === 'off' ? t('home.off') : t(home.mode === 'local' ? 'home.local' : 'home.external', { relay: home.relay ?? '' })}</p>
      {home.mode !== 'off' && (
        <p className={css.muted} data-testid="aio-home-status">
          {t('home.status', { status: t(`relay.state.${home.status}`) })}
          {home.error !== undefined && ` — ${home.error}`}
        </p>
      )}
      <p className={css.muted}>{t('relay.server', { state: serverState })}</p>
      {relayServer.listening && (serverKey === undefined
        ? <div className={css.actions}><Button variant="outline" size="sm" onClick={() => { void showServerKey() }}>{t('relay.key.show')}</Button></div>
        : (
          <div className={css.issued}>
            <p className={css.muted}>{t('relay.key.hint')}</p>
            <Input readOnly value={serverKey} spellCheck={false} data-testid="aio-relay-key" onFocus={(event) => { event.target.select() }} />
            <div className={css.actions}>
              <Button variant="ghost" size="sm" onClick={() => { setServerKey(undefined) }}>{t('relay.key.hide')}</Button>
            </div>
          </div>
        ))}
      <p className={css.muted}>{t('home.address', { address: home.address })}</p>

      <h4>{t('external.title')}</h4>
      <div className={css.form}>
        <label className={css.field}>
          <span>{t('external.url')}</span>
          <Input value={relayUrl} spellCheck={false} placeholder="wss://relay.example.com/aio-relay/v1" onChange={(event) => { setRelayUrl(event.target.value) }} />
        </label>
        <label className={css.field}>
          <span>{t('external.key')}</span>
          <Input type="password" autoComplete="off" value={relayKey} onChange={(event) => { setRelayKey(event.target.value) }} />
        </label>
        <Button variant="outline" size="sm" disabled={relayUrl.trim() === ''} onClick={() => { void saveRelay(relayUrl, relayKey) }}>{t('external.save')}</Button>
        {home.mode === 'external' && <Button variant="ghost" size="sm" onClick={() => { void saveRelay('', '') }}>{t('external.clear')}</Button>}
      </div>

      <h4>{t('peers')}</h4>
      {snapshot.peers.length === 0 && <p className={css.muted}>{t('peers.none')}</p>}
      <ul className={css.peers}>
        {snapshot.peers.map(peer => (
          <li key={peer.id} data-testid="aio-peer">
            <strong>{peer.name}</strong>
            <span className={css.muted}>{t('peer.created', { time: when(peer.createdAt) })}</span>
            {peer.lastSeenAt !== undefined && <span className={css.muted}>{t('peer.seen', { time: when(peer.lastSeenAt) })}</span>}
            <Button variant="ghost" size="sm" onClick={() => { void revokePeer(peer.id) }}>{t('revoke')}</Button>
          </li>
        ))}
      </ul>
      {issued === undefined
        ? (
          <div className={css.form}>
            <label className={css.field}>
              <span>{t('issue.name')}</span>
              <Input value={peerName} maxLength={80} onChange={(event) => { setPeerName(event.target.value) }} />
            </label>
            <Button variant="primary" size="sm" disabled={peerName.trim() === '' || home.mode === 'off'} onClick={() => { void issue() }}>{t('issue.submit')}</Button>
          </div>
        )
        : (
          <div className={css.issued}>
            <p>{t('issue.once')}</p>
            <textarea className={css.code} readOnly value={issued} rows={3} data-testid="aio-pairing-code" onFocus={(event) => { event.target.select() }} />
            <div className={css.actions}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { void navigator.clipboard.writeText(issued).then(() => { setCopied(true) }, () => undefined) }}
              >
                {copied ? t('issue.copied') : t('issue.copy')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => { setIssued(undefined) }}>{t('issue.done')}</Button>
            </div>
          </div>
        )}
      {error !== undefined && <p className={css.failure} role="alert">{error}</p>}
    </section>
  )
}
