/**
 * All-in-one: connect several DSH machines through a relay so one can browse
 * and operate another's workspaces. Each machine connects out to a relay under
 * a random address; a machine that issued a pairing code accepts end-to-end
 * encrypted channels from the holder of that code, and serves its workspaces,
 * its agent, and its web interface over them. The page reads and changes
 * everything through the `aio` Remote namespace; the `tool-aio` plugin gives
 * agents file transfer and task delegation through {@link AioService.call}.
 * Nothing enters the model context except tool results.
 * @module @deepseek-ai/dsh-aio
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { hostname } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { FailureLimiter, RelayServer, createRelayKey, listenProblem, relayUrlProblem } from '@deepseek-ai/dsh-aio-relay'
import type {} from '@deepseek-ai/dsh-client-connection'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-workspace'
import { ChannelEndpoint, ChannelError } from './channel.ts'
import type { Channel } from './channel.ts'
import { AioError } from './errors.ts'
import { Mux, RpcError } from './mux.ts'
import { RelayConnection } from './relay-client.ts'
import type { RelayState } from './relay-client.ts'
import { MACHINE_ROUTE, machineSocketPath, serveMachineRequest, serveMachineUpgrade } from './routes.ts'
import { createToken, decodePairingCode, encodePairingCode, randomId, relayLabel, tokenDigest } from './security.ts'
import { LocalWeb, PROTOCOL_VERSION, serveStream } from './serve.ts'
import type { ServeHost } from './serve.ts'
import { aioDomain } from './storage.ts'
import type { AioState, StoredMachine, StoredPeer } from './storage.ts'
import type {
  AioErrorCode, AioSnapshot, HomeRelayView, IssuedPairing, MachineHello, MachineStatus, MachineView, PeerView,
  RelayServerView, RemoteOp, RemoteOps, WorkspaceView,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** All-in-one: other DSH machines and this machine's pairings. */
    aio: AioService
  }
}

/** Settings of the relay this machine can run. */
export interface RelayServerConfig {
  enabled: boolean
  host: string
  port: number
  /** PEM certificate chain; with `tlsKeyFile` the relay serves wss. Empty for none. */
  tlsCertFile: string
  /** PEM private key. Empty for none. */
  tlsKeyFile: string
  publicUrl: string
}

/** Plugin configuration. */
export interface Config {
  /** Name other machines see. */
  machineName: string
  relayServer: RelayServerConfig
  /** Allow plain ws:// beyond loopback, for listening and for connecting. */
  allowInsecureTransport: boolean
  /** Handshake and request time limit in milliseconds. */
  requestTimeoutMs: number
  /** Largest file one upload or download moves, in bytes. */
  maxTransferBytes: number
}

const RELAY_SERVER_KEY = credentialKey('aio', 'relay-server')
const HOME_RELAY_KEY = credentialKey('aio', 'home-relay')

function machineKey(id: string): CredentialKey {
  return credentialKey('aio', `machine-${id}`)
}

/** Secrets of one added machine, kept in the credential store. */
interface MachineSecret {
  readonly token: string
  readonly relayKey: string
}

/** One relay connection with its channel endpoint. */
interface RelayLink {
  readonly url: string
  /** Access key; it identifies the relay across spellings of its URL. */
  readonly key: string
  readonly connection: RelayConnection
  readonly endpoint: ChannelEndpoint
  state: RelayState
}

/** Last check of an added machine. */
interface MachineCheck {
  readonly status: MachineStatus
  readonly error?: string
  readonly hello?: MachineHello
  readonly checkedAt: string
}

function now(): string {
  return new Date().toISOString()
}

function dshVersion(): string {
  try {
    const require = createRequire(import.meta.url)
    return (require('@deepseek-ai/dsh-typert-protocol/package.json') as { version: string }).version
  } catch {
    /* v8 ignore next -- the protocol package is a required peer */
    return 'unknown'
  }
}

/** Translate a channel or RPC failure into this service's refusal. */
function refusal(error: unknown): AioError {
  if (error instanceof AioError) return error
  if (error instanceof ChannelError) {
    return error.end === 'unauthorized'
      ? new AioError('unauthorized', 'The other machine refused this pairing; it may have been revoked. Ask for a new pairing code.')
      : new AioError('unreachable', 'The other machine is not reachable through its relay right now.')
  }
  if (error instanceof RpcError) {
    const known: readonly string[] = ['invalid-input', 'not-found', 'unreachable', 'unauthorized', 'incompatible', 'outside-workspace', 'too-large', 'timeout', 'remote-failed']
    const code = (known.includes(error.code) ? error.code : 'remote-failed') as AioErrorCode
    return new AioError(code, error.message)
  }
  return new AioError('remote-failed', error instanceof Error ? error.message : String(error))
}

/** The All-in-one Host side. */
export class AioService extends TypertRemoteService {
  static inject = ['storageDomain', 'credentials']

  static Config: z<Config> = z.object({
    machineName: z.string().default(hostname()),
    relayServer: z.object({
      enabled: z.boolean().default(false),
      host: z.string().default('127.0.0.1'),
      port: z.natural().max(65_535).default(7400),
      tlsCertFile: z.string().default(''),
      tlsKeyFile: z.string().default(''),
      publicUrl: z.string().default(''),
    }).default({ enabled: false, host: '127.0.0.1', port: 7400, tlsCertFile: '', tlsKeyFile: '', publicUrl: '' }),
    allowInsecureTransport: z.boolean().default(false),
    requestTimeoutMs: z.natural().min(1000).max(600_000).default(30_000),
    maxTransferBytes: z.natural().min(1024).max(512 * 1024 * 1024).default(20 * 1024 * 1024),
  })

  private readonly ready: Promise<Domain<typeof aioDomain>>
  private current: AioState | undefined
  private writes: Promise<void> = Promise.resolve()
  private stopped = false
  private readonly links = new Map<string, RelayLink>()
  private readonly muxes = new Map<string, Mux>()
  private readonly opening = new Map<string, Promise<Mux>>()
  private readonly checks = new Map<string, MachineCheck>()
  private readonly seen = new Map<string, string>()
  private readonly limiter = new FailureLimiter(10, 60_000)
  private readonly web: LocalWeb
  private readonly version = dshVersion()
  private relayServer: RelayServer | undefined
  private relayServerError: string | undefined
  private readonly socketRoutes = new Map<string, () => void>()
  private registerSocketRoute: ((id: string) => () => void) | undefined

  /**
   * @param ctx - Host context with storage and credentials.
   * @param config - validated settings.
   */
  constructor(ctx: Context, protected readonly config: Config) {
    super(ctx, 'aio')
    if (config.relayServer.enabled) {
      // Fail the load loudly on a listener that breaks the transport rules.
      const problem = listenProblem({
        host: config.relayServer.host,
        tls: config.relayServer.tlsCertFile !== '' && config.relayServer.tlsKeyFile !== '',
        allowInsecure: config.allowInsecureTransport,
        allowWildcard: false,
      })
      if (problem !== undefined) throw new Error(`aio: relayServer: ${problem}`)
      if ((config.relayServer.tlsCertFile === '') !== (config.relayServer.tlsKeyFile === '')) {
        throw new Error('aio: relayServer.tlsCertFile and relayServer.tlsKeyFile go together')
      }
    }
    if (config.relayServer.publicUrl !== '') {
      const problem = relayUrlProblem(config.relayServer.publicUrl, config.allowInsecureTransport)
      if (problem !== undefined) throw new Error(`aio: relayServer.publicUrl: ${problem}`)
    }
    this.web = new LocalWeb(ctx)
    this.ready = ctx.storageDomain.open(aioDomain)
    ctx.effect(() => {
      void this.start().catch((error: unknown) => { ctx.logger.warn('All-in-one could not start: %s', error instanceof Error ? error.message : String(error)) })
      return async () => {
        this.stopped = true
        for (const mux of this.muxes.values()) mux.close()
        this.muxes.clear()
        for (const link of this.links.values()) {
          link.endpoint.close()
          link.connection.close()
        }
        this.links.clear()
        await this.relayServer?.close()
        this.relayServer = undefined
        /* v8 ignore next -- a domain that failed to open already failed the plugin start */
        const domain = await this.ready.catch(() => undefined)
        await domain?.close()
      }
    }, 'aio: relays and storage')

    ctx.inject(['webServer', 'connection'], (web) => {
      web.effect(() => web.webServer.register({
        kind: 'prefix',
        path: MACHINE_ROUTE,
        handler: (req, res) => serveMachineRequest(web, id => this.machineMux(id), id => this.knows(id), req, res),
      }), 'aio: machine web route')
      this.registerSocketRoute = id => web.webServer.registerUpgrade({
        path: machineSocketPath(id),
        handler: (req, socket, head) => serveMachineUpgrade(web, mid => this.machineMux(mid), id, req, socket, head),
      })
      this.syncSocketRoutes()
      return () => {
        for (const dispose of this.socketRoutes.values()) dispose()
        this.socketRoutes.clear()
        this.registerSocketRoute = undefined
      }
    })
  }

  // --- Remote (the page) ---------------------------------------------------------

  /**
   * Read the state.
   * @returns machines, pairings, relays, and local workspaces.
   */
  @Remote
  async snapshot(): Promise<AioSnapshot> {
    await this.state()
    return this.view()
  }

  /**
   * Check every added machine again.
   * @returns the state after the checks.
   */
  @Remote
  async refresh(): Promise<AioSnapshot> {
    await this.checkAll()
    return this.view()
  }

  /**
   * Add a machine from the pairing code it issued.
   * @param code - pairing code.
   * @param name - name to show; empty uses the name the machine gives itself.
   * @returns the state with the new machine.
   * @throws {RemoteError} `aio/refused` with `invalid-input`, `unauthorized`, `unreachable`, or `incompatible`.
   */
  @Remote
  async addMachine(code: string, name: string): Promise<AioSnapshot> {
    return remote(async () => {
      await this.add(code, name)
      return this.view()
    })
  }

  /**
   * Forget an added machine and its secrets.
   * @param machineId - machine id.
   * @returns the state without it.
   */
  @Remote
  async removeMachine(machineId: string): Promise<AioSnapshot> {
    return remote(async () => {
      await this.remove(machineId)
      return this.view()
    })
  }

  /**
   * Allow a new machine to connect: issue a pairing code, shown once.
   * @param name - name of the machine that will use it.
   * @returns the peer, its code, and the state.
   * @throws {RemoteError} `aio/refused` with `invalid-input` when this machine is not reachable through any relay.
   */
  @Remote
  async issuePairing(name: string): Promise<IssuedPairing> {
    return remote(() => this.issue(name))
  }

  /**
   * Revoke a pairing: the machine is disconnected at once and cannot reconnect.
   * @param peerId - peer id.
   * @returns the state without it.
   */
  @Remote
  async revokePeer(peerId: string): Promise<AioSnapshot> {
    return remote(async () => {
      await this.revoke(peerId)
      return this.view()
    })
  }

  /**
   * Make this machine reachable through an external relay, or stop using one.
   * @param url - relay WebSocket URL; empty to stop.
   * @param key - relay access key; empty keeps the stored key for the same URL.
   * @returns the state.
   */
  @Remote
  async setHomeRelay(url: string, key: string): Promise<AioSnapshot> {
    return remote(async () => {
      await this.useHomeRelay(url.trim(), key.trim())
      return this.view()
    })
  }

  /**
   * Read the access key of the relay this machine runs, for another machine's external-relay setting.
   * @returns the key.
   * @throws {RemoteError} `aio/refused` with `not-found` when the built-in relay is not running.
   */
  @Remote
  async relayServerKey(): Promise<string> {
    return remote(async () => {
      const key = this.relayServer === undefined ? undefined : await this.readSecret(RELAY_SERVER_KEY)
      if (key === undefined) throw new AioError('not-found', 'The built-in relay is not running.')
      return key
    })
  }

  // --- Native API (the tools) ----------------------------------------------------

  /**
   * Added machines with their last check, checking them first.
   * @returns machine views.
   */
  async machines(): Promise<readonly MachineView[]> {
    await this.checkAll()
    return this.view().machines
  }

  /**
   * Run one operation on another machine.
   * @param machine - machine id or name (case-insensitive).
   * @param op - operation.
   * @param args - its arguments.
   * @param signal - cancellation.
   * @returns its result.
   * @throws {AioError} with the refusal code.
   */
  async call<O extends RemoteOp>(machine: string, op: O, args: RemoteOps[O]['args'], signal?: AbortSignal): Promise<RemoteOps[O]['result']> {
    const target = this.resolveMachine(machine)
    const timeout = op === 'ask'
      ? ((args as RemoteOps['ask']['args']).waitSeconds * 1000) + this.config.requestTimeoutMs
      : this.config.requestTimeoutMs
    try {
      return await this.request(target.id, op, args, timeout, signal) as RemoteOps[O]['result']
    } catch (error) {
      if (signal?.aborted === true) throw signal.reason
      throw refusal(error)
    }
  }

  /** Largest file one transfer moves. */
  get maxTransferBytes(): number {
    return this.config.maxTransferBytes
  }

  /**
   * Find an added machine.
   * @param machine - id or name.
   * @returns the stored machine.
   * @throws {AioError} `not-found`.
   */
  resolveMachine(machine: string): StoredMachine {
    const machines = this.stored().machines
    const found = machines.find(m => m.id === machine)
      ?? machines.find(m => m.name.toLowerCase() === machine.toLowerCase())
    if (found !== undefined) return found
    const names = machines.map(m => m.name).join(', ')
    throw new AioError('not-found', `No machine "${machine}". Machines: ${names === '' ? '(none added)' : names}.`)
  }

  // --- State ---------------------------------------------------------------------

  /** Whether the service is being disposed; read through a call so checks after `await` stay meaningful. */
  private halted(): boolean {
    return this.stopped
  }

  private knows(machineId: string): boolean {
    return this.stored().machines.some(m => m.id === machineId)
  }

  private stored(): AioState {
    return this.current ?? { address: '', homeRelayUrl: '', machines: [], peers: [] }
  }

  private async state(): Promise<AioState> {
    if (this.current !== undefined) return this.current
    const domain = await this.ready
    this.current ??= domain.global.get()
    return this.current
  }

  /** Apply one change after every earlier one; the change is visible only once stored. */
  private mutate(change: (state: AioState) => AioState): Promise<AioState> {
    const run = this.writes.then(async () => {
      const domain = await this.ready
      const next = change(await this.state())
      await domain.global.set(next)
      this.current = next
      return next
    })
    this.writes = run.then(() => undefined, () => undefined)
    return run
  }

  private async start(): Promise<void> {
    const state = await this.state()
    if (state.address === '') await this.mutate(s => ({ ...s, address: randomId('m', 16) }))
    if (this.halted()) return
    if (this.config.relayServer.enabled) await this.startRelayServer()
    if (this.halted()) return
    await this.connectHome()
    for (const machine of this.stored().machines) {
      const secret = await this.machineSecret(machine.id)
      if (secret !== undefined) this.link(machine.relayUrl, secret.relayKey, false)
    }
    this.syncSocketRoutes()
    void this.checkAll()
  }

  private async startRelayServer(): Promise<void> {
    const settings = this.config.relayServer
    let key = await this.readSecret(RELAY_SERVER_KEY)
    if (key === undefined) {
      key = createRelayKey()
      await this.writeSecret(RELAY_SERVER_KEY, key)
    }
    try {
      const server = new RelayServer({
        host: settings.host,
        port: settings.port,
        key,
        allowInsecure: this.config.allowInsecureTransport,
        allowWildcard: false,
        ...settings.tlsCertFile === '' ? {} : { tls: { cert: readFileSync(settings.tlsCertFile), key: readFileSync(settings.tlsKeyFile) } },
        log: (level, message) => { this.ctx.logger[level]('%s', message) },
      })
      await server.listen()
      if (this.stopped) {
        await server.close()
        return
      }
      this.relayServer = server
      this.relayServerError = undefined
    } catch (error) {
      this.relayServerError = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn('All-in-one relay did not start: %s', this.relayServerError)
    }
  }

  /** URL other machines use to reach the relay this machine runs. */
  private relayServerUrl(): string | undefined {
    const server = this.relayServer
    if (server === undefined) return undefined
    return this.config.relayServer.publicUrl === '' ? server.url : this.config.relayServer.publicUrl
  }

  /** Relay URL and key through which this machine accepts channels. */
  private async homeRelay(): Promise<{ url: string; key: string; local: boolean } | undefined> {
    const external = this.stored().homeRelayUrl
    if (external !== '') {
      const key = await this.readSecret(HOME_RELAY_KEY)
      return key === undefined ? undefined : { url: external, key, local: false }
    }
    const server = this.relayServer
    const key = server === undefined ? undefined : await this.readSecret(RELAY_SERVER_KEY)
    return server === undefined || key === undefined ? undefined : { url: server.url, key, local: true }
  }

  private async connectHome(): Promise<void> {
    const home = await this.homeRelay()
    if (home !== undefined && !this.stopped) this.link(home.url, home.key, home.local)
  }

  private async useHomeRelay(url: string, key: string): Promise<void> {
    const previous = this.stored().homeRelayUrl
    if (url !== '') {
      const problem = relayUrlProblem(url, this.config.allowInsecureTransport)
      if (problem !== undefined) throw new AioError('invalid-input', `Relay address: ${problem}.`)
      if (key === '' && (url !== previous || (await this.readSecret(HOME_RELAY_KEY)) === undefined)) {
        throw new AioError('invalid-input', 'Enter the relay\'s access key.')
      }
      if (key !== '') await this.writeSecret(HOME_RELAY_KEY, key)
    } else {
      await this.ctx.credentials.deleteRecord(HOME_RELAY_KEY)
    }
    await this.mutate(s => ({ ...s, homeRelayUrl: url }))
    if (previous !== '' && previous !== url) this.unlinkIfUnused(previous)
    if (url !== '' && key !== '') this.unlink(url)
    await this.connectHome()
  }

  // --- Relays and channels -------------------------------------------------------

  private link(url: string, key: string, local: boolean): RelayLink {
    const existing = this.links.get(url)
    if (existing !== undefined) return existing
    const address = this.stored().address
    const holder: { link?: RelayLink } = {}
    const endpoint = new ChannelEndpoint({
      send: (to, payload) => holder.link?.connection.send(to, payload) ?? false,
      pairing: (pairId) => {
        const peer = this.stored().peers.find(p => p.id === pairId)
        return peer === undefined ? undefined : { peerId: peer.id, psk: Buffer.from(peer.tokenSha256, 'hex') }
      },
      blocked: from => this.limiter.blocked(from),
      failed: (from) => {
        if (this.limiter.fail(from)) this.ctx.logger.warn('All-in-one: refusing relay address %s for a minute after failed pairings', from)
      },
      accepted: (channel, peerId) => { this.accept(channel, peerId, holder.link) },
      timeoutMs: this.config.requestTimeoutMs,
    })
    const connection = new RelayConnection(url, key, address, {
      data: (from, payload) => { endpoint.receive(from, payload) },
      gone: (gone) => { endpoint.gone(gone) },
      state: (state) => {
        if (holder.link !== undefined) holder.link.state = state
        if (state.kind === 'offline') {
          for (const [id, mux] of this.muxes) {
            if (this.stored().machines.find(m => m.id === id)?.relayUrl === url) mux.close()
          }
        }
      },
    }, local)
    const link: RelayLink = { url, key, connection, endpoint, state: connection.state }
    holder.link = link
    this.links.set(url, link)
    return link
  }

  /**
   * The URL under which this machine is already connected to a relay. A relay admits one connection per
   * address, so a relay reached under another spelling of its URL (an IP, a host name, a public address;
   * recognized by its access key) must be used through the existing connection.
   * @param url - relay URL from a pairing code.
   * @param key - that relay's access key.
   * @returns the URL of the open connection to the same relay, else `url`.
   */
  private connectedRelayUrl(url: string, key: string): string {
    if (this.links.has(url)) return url
    for (const link of this.links.values()) {
      if (link.key === key) return link.url
    }
    return url
  }

  private unlink(url: string): void {
    const link = this.links.get(url)
    if (link === undefined) return
    link.endpoint.close()
    link.connection.close()
    this.links.delete(url)
  }

  private unlinkIfUnused(url: string): void {
    const state = this.stored()
    const local = this.relayServer?.url
    if (state.homeRelayUrl === url || local === url || state.machines.some(m => m.relayUrl === url)) return
    this.unlink(url)
  }

  /** Serve a channel a paired machine opened. */
  private accept(channel: Channel, peerId: string, link: RelayLink | undefined): void {
    const peer = this.stored().peers.find(p => p.id === peerId)
    /* v8 ignore next -- the endpoint accepts only pairings this lookup just found */
    if (peer === undefined || link === undefined) {
      channel.end('unauthorized')
      return
    }
    this.seen.set(peerId, now())
    const host: ServeHost = {
      ctx: this.ctx,
      machineName: () => this.config.machineName,
      dshVersion: this.version,
      maxTransferBytes: this.config.maxTransferBytes,
      workspaces: () => this.localWorkspaces(),
      web: this.web,
    }
    void new Mux(channel, { congested: () => link.connection.congested, drained: () => link.connection.drained() }, (open, stream) => {
      this.seen.set(peerId, now())
      serveStream(host, peer.name, open, stream)
    })
  }

  /**
   * Call a machine, handshaking again once when the other side reports the channel stale
   * (it restarted, or revoked the pairing): such a call was never processed there.
   */
  private async request(machineId: string, method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      const mux = await this.machineMux(machineId)
      try {
        return await mux.call(method, params, timeoutMs, signal)
      } catch (error) {
        if (attempt === 0 && error instanceof RpcError && error.code === 'stale') continue
        throw error
      }
    }
  }

  /** Open, or reuse, the multiplexer to an added machine. */
  private machineMux(machineId: string): Promise<Mux> {
    const existing = this.muxes.get(machineId)
    if (existing?.open === true) return Promise.resolve(existing)
    const pending = this.opening.get(machineId)
    if (pending !== undefined) return pending
    const opening = (async () => {
      const machine = this.stored().machines.find(m => m.id === machineId)
      if (machine === undefined) throw new AioError('not-found', 'No such machine.')
      const secret = await this.machineSecret(machineId)
      if (secret === undefined) throw new AioError('unauthorized', 'The pairing secret of this machine is missing; add it again.')
      const link = this.link(machine.relayUrl, secret.relayKey, false)
      if (link.state.kind !== 'online') await this.waitOnline(link)
      const channel = await link.endpoint.open(machine.address, machine.pairId, Buffer.from(tokenDigest(secret.token), 'hex'))
      const mux = new Mux(channel, { congested: () => link.connection.congested, drained: () => link.connection.drained() })
      this.adopt(machineId, mux)
      return mux
    })()
    this.opening.set(machineId, opening)
    const clear = (): void => { this.opening.delete(machineId) }
    opening.then(clear, clear)
    return opening
  }

  private async waitOnline(link: RelayLink): Promise<void> {
    const deadline = Date.now() + this.config.requestTimeoutMs
    while (link.state.kind !== 'online') {
      if (Date.now() > deadline || this.stopped) {
        throw new AioError('unreachable', `The relay ${relayLabel(link.url)} is not reachable${link.state.kind === 'offline' ? `: ${link.state.reason}` : ''}.`)
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, 100).unref() })
    }
  }

  // --- Machines ------------------------------------------------------------------

  private async add(code: string, name: string): Promise<void> {
    const parsed = decodePairingCode(code)
    if (parsed === undefined) throw new AioError('invalid-input', 'This is not a pairing code. Copy the whole code from the other machine\'s All-in-one page.')
    const problem = relayUrlProblem(parsed.relayUrl, this.config.allowInsecureTransport)
    if (problem !== undefined) throw new AioError('invalid-input', `The pairing code's relay: ${problem}.`)
    const state = await this.state()
    if (parsed.address === state.address) throw new AioError('invalid-input', 'This pairing code was issued by this machine.')
    const relayUrl = this.connectedRelayUrl(parsed.relayUrl, parsed.relayKey)
    const existing = state.machines.find(m => m.address === parsed.address && m.relayUrl === relayUrl)
    const id = existing?.id ?? randomId('', 4)
    const secret: MachineSecret = { token: parsed.token, relayKey: parsed.relayKey }
    const machine: StoredMachine = {
      id,
      name: name.trim().slice(0, 80),
      relayUrl,
      address: parsed.address,
      pairId: parsed.pairId,
      tokenHint: parsed.token.slice(-4),
      addedAt: existing?.addedAt ?? now(),
    }
    // Nothing is stored and no working connection is replaced until the code proves itself.
    const { hello, mux } = await this.greet(machine, secret)
    await this.writeSecret(machineKey(id), JSON.stringify(secret))
    const named: StoredMachine = { ...machine, name: machine.name === '' ? hello.name.slice(0, 80) : machine.name }
    await this.mutate(s => ({ ...s, machines: [...s.machines.filter(m => m.id !== id), named] }))
    this.muxes.get(id)?.close()
    this.adopt(id, mux)
    this.checks.set(id, { status: 'online', hello, checkedAt: now() })
    this.syncSocketRoutes()
  }

  /** Open a channel with a pairing and say hello, without storing anything. */
  private async greet(machine: StoredMachine, secret: MachineSecret): Promise<{ hello: MachineHello; mux: Mux }> {
    const link = this.link(machine.relayUrl, secret.relayKey, false)
    try {
      if (link.state.kind !== 'online') await this.waitOnline(link)
      const channel = await link.endpoint.open(machine.address, machine.pairId, Buffer.from(tokenDigest(secret.token), 'hex'))
      const mux = new Mux(channel, { congested: () => link.connection.congested, drained: () => link.connection.drained() })
      const hello = await mux.call('hello', {}, this.config.requestTimeoutMs) as MachineHello
      if (hello.protocol !== PROTOCOL_VERSION) {
        mux.close()
        throw new AioError('incompatible', `The other machine speaks All-in-one protocol ${hello.protocol}; this one speaks ${PROTOCOL_VERSION}. Update the plugin on both.`)
      }
      return { hello, mux }
    } catch (error) {
      this.unlinkIfUnused(machine.relayUrl)
      throw refusal(error)
    }
  }

  /** Keep a multiplexer as the machine's connection until its channel ends. */
  private adopt(machineId: string, mux: Mux): void {
    this.muxes.set(machineId, mux)
    const channel = mux.channel
    const previous = channel.onEnd
    channel.onEnd = (end) => {
      if (this.muxes.get(machineId) === mux) this.muxes.delete(machineId)
      previous(end)
    }
  }

  private async remove(machineId: string): Promise<void> {
    const machine = this.stored().machines.find(m => m.id === machineId)
    if (machine === undefined) throw new AioError('not-found', 'No such machine.')
    this.muxes.get(machineId)?.close()
    this.muxes.delete(machineId)
    this.checks.delete(machineId)
    await this.mutate(s => ({ ...s, machines: s.machines.filter(m => m.id !== machineId) }))
    await this.ctx.credentials.deleteRecord(machineKey(machineId))
    this.unlinkIfUnused(machine.relayUrl)
    this.syncSocketRoutes()
  }

  private async checkAll(): Promise<void> {
    const machines = (await this.state()).machines
    await Promise.all(machines.map(async (machine) => {
      try {
        const hello = await this.request(machine.id, 'hello', {}, this.config.requestTimeoutMs) as MachineHello
        this.checks.set(machine.id, hello.protocol === PROTOCOL_VERSION
          ? { status: 'online', hello, checkedAt: now() }
          : { status: 'incompatible', error: `protocol ${hello.protocol}`, checkedAt: now() })
      } catch (error) {
        const failure = refusal(error)
        this.checks.set(machine.id, {
          status: failure.code === 'unauthorized' ? 'unauthorized' : 'offline',
          error: failure.message,
          checkedAt: now(),
        })
      }
    }))
  }

  private syncSocketRoutes(): void {
    const register = this.registerSocketRoute
    if (register === undefined) return
    const ids = new Set(this.stored().machines.map(m => m.id))
    for (const [id, dispose] of this.socketRoutes) {
      if (ids.has(id)) continue
      dispose()
      this.socketRoutes.delete(id)
    }
    for (const id of ids) {
      if (!this.socketRoutes.has(id)) this.socketRoutes.set(id, register(id))
    }
  }

  // --- Pairings ------------------------------------------------------------------

  private async issue(name: string): Promise<IssuedPairing> {
    const label = name.trim()
    if (label === '' || label.length > 80) throw new AioError('invalid-input', 'Name the machine that will use the pairing (1–80 characters).')
    const home = await this.homeRelay()
    if (home === undefined) {
      throw new AioError('invalid-input', 'This machine is not reachable through any relay. Turn on the built-in relay in the plugin settings, or set an external relay first.')
    }
    const relayUrl = home.local ? (this.relayServerUrl() ?? home.url) : home.url
    const token = createToken()
    const peer: StoredPeer = { id: randomId('p', 8), name: label, tokenSha256: tokenDigest(token), createdAt: now() }
    await this.mutate(s => ({ ...s, peers: [...s.peers, peer] }))
    const code = encodePairingCode({
      relayUrl, relayKey: home.key, address: this.stored().address, pairId: peer.id, token, name: this.config.machineName,
    })
    return { peer: this.peerView(peer), code, snapshot: this.view() }
  }

  private async revoke(peerId: string): Promise<void> {
    if (!this.stored().peers.some(p => p.id === peerId)) throw new AioError('not-found', 'No such pairing.')
    await this.mutate(s => ({ ...s, peers: s.peers.filter(p => p.id !== peerId) }))
    for (const link of this.links.values()) link.endpoint.endPeer(peerId)
    this.seen.delete(peerId)
  }

  // --- Secrets -------------------------------------------------------------------

  private async readSecret(key: CredentialKey): Promise<string | undefined> {
    const record = await this.ctx.credentials.readRecord(key)
    return record?.kind === 'api-key' ? record.key : undefined
  }

  private async writeSecret(key: CredentialKey, value: string): Promise<void> {
    await this.ctx.credentials.modifyRecord(key, () => Promise.resolve({ kind: 'api-key', key: value }))
  }

  private async machineSecret(id: string): Promise<MachineSecret | undefined> {
    const raw = await this.readSecret(machineKey(id))
    if (raw === undefined) return undefined
    try {
      const parsed = JSON.parse(raw) as Partial<MachineSecret>
      return typeof parsed.token === 'string' && typeof parsed.relayKey === 'string' ? { token: parsed.token, relayKey: parsed.relayKey } : undefined
    } catch {
      return undefined
    }
  }

  // --- Views ---------------------------------------------------------------------

  private localWorkspaces(): WorkspaceView[] {
    const registry = this.ctx.get('workspaceRegistry')
    if (registry === undefined) return []
    return registry.list().map(w => ({ id: w.id, title: w.title, path: w.path, sessionCount: w.sessionIds.length }))
  }

  private peerView(peer: StoredPeer): PeerView {
    const seen = this.seen.get(peer.id)
    return { id: peer.id, name: peer.name, createdAt: peer.createdAt, ...seen === undefined ? {} : { lastSeenAt: seen } }
  }

  private machineView(machine: StoredMachine): MachineView {
    const check = this.checks.get(machine.id)
    const hello = check?.hello
    return {
      id: machine.id,
      name: machine.name,
      relay: relayLabel(machine.relayUrl),
      tokenHint: machine.tokenHint,
      status: check?.status ?? 'unknown',
      ...check?.error === undefined ? {} : { error: check.error },
      ...hello === undefined ? {} : { dshVersion: hello.dshVersion },
      webAvailable: hello?.webAvailable ?? false,
      workspaces: hello?.workspaces ?? [],
      ...check === undefined ? {} : { checkedAt: check.checkedAt },
    }
  }

  private homeView(): HomeRelayView {
    const state = this.stored()
    const url = state.homeRelayUrl !== '' ? state.homeRelayUrl : this.relayServer?.url
    const mode = state.homeRelayUrl !== '' ? 'external' : this.relayServer === undefined ? 'off' : 'local'
    const link = url === undefined ? undefined : this.links.get(url)
    const status = link === undefined ? (mode === 'off' ? 'off' : 'connecting') : link.state.kind
    return {
      mode,
      ...url === undefined ? {} : { relay: relayLabel(mode === 'local' ? (this.relayServerUrl() ?? url) : url) },
      status,
      ...link?.state.kind === 'offline' ? { error: link.state.reason } : {},
      address: state.address,
    }
  }

  private relayServerView(): RelayServerView {
    const server = this.relayServer
    const url = this.relayServerUrl()
    return {
      enabled: this.config.relayServer.enabled,
      listening: server !== undefined,
      ...url === undefined ? {} : { url },
      clients: server?.stats.clients ?? 0,
      ...this.relayServerError === undefined ? {} : { error: this.relayServerError },
    }
  }

  private view(): AioSnapshot {
    const state = this.stored()
    return {
      machineName: this.config.machineName,
      localWorkspaces: this.localWorkspaces(),
      machines: state.machines.map(m => this.machineView(m)),
      peers: state.peers.map(p => this.peerView(p)),
      home: this.homeView(),
      relayServer: this.relayServerView(),
    }
  }
}

export default AioService

/** Run a native method for a Remote caller, carrying its refusal code across the transport. */
async function remote<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error: unknown) {
    if (error instanceof AioError) throw new RemoteError('aio/refused', error.message, { code: error.code })
    throw error
  }
}
