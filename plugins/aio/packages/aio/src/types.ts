/** Types shared by the All-in-one Host service, its tools, and its page. */

/** Stable refusal classes of the All-in-one service. */
export type AioErrorCode =
  /** A request argument is malformed (address, token, name, path). */
  | 'invalid-input'
  /** No machine, peer, or workspace answers to the given name. */
  | 'not-found'
  /** The other machine did not answer (network, timeout, TLS). */
  | 'unreachable'
  /** The other machine refused the access token. */
  | 'unauthorized'
  /** The other machine speaks a different All-in-one protocol version. */
  | 'incompatible'
  /** A path leaves the workspace directory. */
  | 'outside-workspace'
  /** A file is larger than the transfer limit. */
  | 'too-large'
  /** The other machine did not answer within the time limit. */
  | 'timeout'
  /** The other machine failed the request for another reason. */
  | 'remote-failed'

/** One workspace of a machine, as the page and the tools show it. */
export interface WorkspaceView {
  readonly id: string
  readonly title: string
  /** Absolute directory on that machine. */
  readonly path: string
  readonly sessionCount: number
}

/** Reachability of a remote machine at its last check. */
export type MachineStatus = 'unknown' | 'online' | 'offline' | 'unauthorized' | 'incompatible'

/** A remote machine this one connects to. Never carries the token or the relay key. */
export interface MachineView {
  readonly id: string
  /** Name chosen when the machine was added (defaults to the name it gives itself). */
  readonly name: string
  /** Host and port of the relay it is reached through. */
  readonly relay: string
  /** Last four characters of the stored token, for recognising it. */
  readonly tokenHint: string
  readonly status: MachineStatus
  /** Why the last check failed. */
  readonly error?: string
  readonly dshVersion?: string
  /** Whether its web interface can be opened from here. */
  readonly webAvailable: boolean
  readonly workspaces: readonly WorkspaceView[]
  /** ISO time of the last check. */
  readonly checkedAt?: string
}

/** A machine allowed to connect to this one. Never carries the token. */
export interface PeerView {
  readonly id: string
  readonly name: string
  readonly createdAt: string
  /** ISO time of its last request since this process started. */
  readonly lastSeenAt?: string
}

/** Connection state of one relay. */
export type RelayStatus = 'off' | 'connecting' | 'online' | 'offline'

/** How other machines reach this one. */
export interface HomeRelayView {
  /** `off`: not reachable; `local`: through the relay this machine runs; `external`: through a configured relay. */
  readonly mode: 'off' | 'local' | 'external'
  /** Host and port of the relay. */
  readonly relay?: string
  readonly status: RelayStatus
  /** Why it is offline. */
  readonly error?: string
  /** This machine's address on relays. */
  readonly address: string
}

/** The relay this machine runs, when enabled in the settings. */
export interface RelayServerView {
  readonly enabled: boolean
  readonly listening: boolean
  /** Address other machines connect to. */
  readonly url?: string
  readonly clients: number
  /** Why it is not listening. */
  readonly error?: string
}

/** What the page reads. */
export interface AioSnapshot {
  readonly machineName: string
  readonly localWorkspaces: readonly WorkspaceView[]
  readonly machines: readonly MachineView[]
  readonly peers: readonly PeerView[]
  readonly home: HomeRelayView
  readonly relayServer: RelayServerView
}

/** A newly allowed peer and its pairing code, which is shown exactly once. */
export interface IssuedPairing {
  readonly peer: PeerView
  /** Contains the token and the relay key; give it only to the machine being paired. */
  readonly code: string
  readonly snapshot: AioSnapshot
}

/** One directory entry on a remote machine. */
export interface RemoteEntry {
  readonly name: string
  readonly kind: 'file' | 'directory' | 'other'
  /** Bytes, for files. */
  readonly size?: number
}

/** A listed remote directory. */
export interface RemoteListing {
  /** Workspace-relative directory, `.` for the root. */
  readonly path: string
  readonly entries: readonly RemoteEntry[]
  /** Whether entries past the limit were left out. */
  readonly truncated: boolean
}

/** A read remote file. */
export interface RemoteFile {
  readonly path: string
  readonly content: string
  /** Byte offset the content starts at. */
  readonly offset: number
  readonly totalBytes: number
  /** Whether bytes after the content were left out. */
  readonly truncated: boolean
}

/** A written remote file. */
export interface RemoteWrite {
  readonly path: string
  readonly bytes: number
  readonly created: boolean
}

/** A whole file read for a transfer. */
export interface RemoteBytes {
  readonly path: string
  /** Content, base64-encoded. */
  readonly data: string
  readonly size: number
}

/** What B's agent did with a task from another machine. */
export interface AgentTaskResult {
  /** Session created on the machine for the task. */
  readonly sessionId: string
  /** `answered`: the agent finished; `running`: still working when the wait ended; `failed`: the turn failed. */
  readonly status: 'answered' | 'running' | 'failed'
  /** The agent's final answer, or what it had said so far. */
  readonly answer: string
}

/** What one machine tells another about itself. */
export interface MachineHello {
  readonly protocol: number
  readonly name: string
  readonly dshVersion: string
  readonly workspaces: readonly WorkspaceView[]
  /** Whether the web interface can be opened from the other machine. */
  readonly webAvailable: boolean
}

/** Operations one machine runs in its workspaces for another. */
export interface RemoteOps {
  hello: { readonly args: Record<string, never>; readonly result: MachineHello }
  list: { readonly args: { readonly workspace: string; readonly path: string }; readonly result: RemoteListing }
  read: {
    readonly args: { readonly workspace: string; readonly path: string; readonly offset: number; readonly maxBytes: number }
    readonly result: RemoteFile
  }
  write: { readonly args: { readonly workspace: string; readonly path: string; readonly content: string }; readonly result: RemoteWrite }
  readBytes: { readonly args: { readonly workspace: string; readonly path: string }; readonly result: RemoteBytes }
  writeBytes: { readonly args: { readonly workspace: string; readonly path: string; readonly data: string }; readonly result: RemoteWrite }
  ask: {
    readonly args: { readonly workspace: string; readonly task: string; readonly waitSeconds: number }
    readonly result: AgentTaskResult
  }
}

/** Name of one remote operation. */
export type RemoteOp = keyof RemoteOps

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A All-in-one request the service refused. */
    'aio/refused': { readonly code: AioErrorCode }
  }
}
