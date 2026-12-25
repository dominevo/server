import type {
  NetReachDoneResult,
  NetReachListResult,
  NetReachProbeResult,
  NetReachRefusal,
  NetReachSaveResult,
  NetSaveGuard,
  NetShareProtocol,
  NetShareRoute,
  NetShareWriteMode,
} from '@dominevo/types'
import { NET_SHARE_PROTOCOLS, NetShareProtocolSchema } from '@dominevo/types'
import { withoutLeftoverPaths } from './save-part.js'
import {
  type ByteSpan,
  type FileAccessCheck,
  type SftpFileStat,
  type SftpReadOpen,
  type SftpWriteOpen,
  sftpList,
  sftpMkdir,
  sftpOpenRead,
  sftpOpenWrite,
  sftpProbe,
  sftpRemove,
  sftpRename,
  sftpStatFile,
} from './sftp.js'
import { SFTP_DEADLINE_MS } from './sftp-bounded.js'
import { sftpSaveText } from './sftp-save.js'

/** Where and as whom one operation connects, tagged by the protocol that carries it. */
export type ShareConnection =
  | ({ readonly protocol: 'sftp' } & Extract<NetShareRoute, { protocol: 'sftp' }>['connection'])
  | ({ readonly protocol: 'smb' } & Extract<NetShareRoute, { protocol: 'smb' }>['connection'])

export type SftpConnection = Extract<ShareConnection, { protocol: 'sftp' }>
export type SmbConnection = Extract<ShareConnection, { protocol: 'smb' }>

/** The connection a route carries. */
export function connectionOf(route: NetShareRoute): ShareConnection {
  return route.protocol === 'sftp'
    ? { protocol: 'sftp', ...route.connection }
    : { protocol: 'smb', ...route.connection }
}

/** A backend handed a connection of another protocol: refused by name, never a cast. */
export function connectionMismatch(
  backend: NetShareProtocol,
  got: ShareConnection,
): NetReachRefusal {
  return {
    kind: 'refused',
    reason: 'kind-not-supported',
    detail: `the ${backend} backend was handed a ${got.protocol} connection`,
  }
}

export type ShareFileStat = SftpFileStat
export type ShareReadOpen = SftpReadOpen
export type ShareWriteOpen = SftpWriteOpen

/** One text to save. The content was already checked: UTF-8, under the edit limit. */
export interface SaveTextRequest {
  readonly content: Buffer
  readonly guard:
    | Extract<NetSaveGuard, { mode: 'replace' }>
    /** `likePath`: the file this is a copy of. Where the protocol has modes the copy is no more readable. */
    | { readonly mode: 'create'; readonly likePath?: string }
  /** Told the path of a temporary copy that could not be removed. Nobody removes it later. */
  readonly onLeftover: (path: string) => void
}

/**
 * The file operations a share protocol offers, one connection per call. A
 * backend is stateless; bytes leave and enter as streams (they reach another
 * addon through `ctx.peerBytes`, D613).
 */
export interface ShareBackend {
  readonly protocol: NetShareProtocol
  list(conn: ShareConnection, path: string): Promise<NetReachListResult>
  stat(conn: ShareConnection, path: string, check?: FileAccessCheck): Promise<ShareFileStat>
  /** The whole file, or `span` of it and never a byte more. */
  openRead(conn: ShareConnection, path: string, span?: ByteSpan): Promise<ShareReadOpen>
  /**
   * Save an edited text. `replace` writes only over the content it expects and otherwise answers
   * `changed`; `create` only where nothing has the name. The mode of a replaced file is kept, its owner
   * where the account may, and a link's target is written while the link stays. A file the account may not
   * write is `denied`. Every refusal but `outcome-unknown` leaves the file as it was, and every call ends.
   */
  saveText(
    conn: ShareConnection,
    path: string,
    request: SaveTextRequest,
  ): Promise<NetReachSaveResult>
  /** Both modes fill a `.part`; `commit` puts it in place. `create` refuses a taken name (never overwrites); `replace` swaps it in (a failed write leaves the original). */
  openWrite(
    conn: ShareConnection,
    path: string,
    mode: NetShareWriteMode,
    /** Told the path of a temporary copy a finished `replace` could not remove. */
    onLeftover?: (path: string) => void,
  ): Promise<ShareWriteOpen>
  mkdir(conn: ShareConnection, path: string): Promise<NetReachDoneResult>
  rename(conn: ShareConnection, from: string, to: string): Promise<NetReachDoneResult>
  /** A folder with content is refused unless `recursive`. */
  remove(
    conn: ShareConnection,
    path: string,
    options: { readonly recursive: boolean },
  ): Promise<NetReachDoneResult>
  /** Reach the server and sign in, then hang up. */
  probe(conn: ShareConnection): Promise<NetReachProbeResult>
}

/** Runs `run` on an sftp connection, or answers the mismatch refusal. */
const onSftp = <T>(
  c: ShareConnection,
  run: (sftp: SftpConnection) => Promise<T>,
): Promise<T | NetReachRefusal> =>
  c.protocol === 'sftp' ? run(c) : Promise.resolve(connectionMismatch('sftp', c))

/** `deadlineMs`: how long a save and a listing may take; the rest is bounded by who asks for it. */
export const createSftpShareBackend = (deadlineMs: number = SFTP_DEADLINE_MS): ShareBackend => ({
  protocol: 'sftp',
  list: (c, path) => onSftp(c, (x) => sftpList(x.target, x.signIn, path, deadlineMs)),
  stat: (c, path, check) => onSftp(c, (x) => sftpStatFile(x.target, x.signIn, path, check)),
  openRead: (c, path, span) => onSftp(c, (x) => sftpOpenRead(x.target, x.signIn, path, span)),
  saveText: (c, path, request) =>
    onSftp(c, (x) => sftpSaveText(x.target, x.signIn, path, request, deadlineMs)),
  openWrite: (c, path, mode, onLeftover) =>
    onSftp(c, (x) => sftpOpenWrite(x.target, x.signIn, path, mode, onLeftover)),
  mkdir: (c, path) => onSftp(c, (x) => sftpMkdir(x.target, x.signIn, path)),
  rename: (c, from, to) => onSftp(c, (x) => sftpRename(x.target, x.signIn, from, to)),
  remove: (c, path, options) => onSftp(c, (x) => sftpRemove(x.target, x.signIn, path, options)),
  probe: (c) => onSftp(c, (x) => sftpProbe(x.target, x.signIn)),
})

export const sftpShareBackend: ShareBackend = createSftpShareBackend()

/** A protocol no backend serves: refused by name, never answered with `undefined`. */
export class UnknownShareProtocolError extends Error {
  constructor(readonly protocol: string) {
    super(`no share backend serves the protocol "${protocol}"`)
    this.name = 'UnknownShareProtocolError'
  }
}

/** The refusal for a protocol nothing serves; it names the protocol in `detail`. */
export interface UnservedProtocolRefusal {
  readonly kind: 'refused'
  readonly reason: 'kind-not-supported'
  readonly detail: string
}

/** A refusal naming the protocol nothing serves; never a thrown error across the mesh. */
export function unservedProtocolRefusal(protocol: string): UnservedProtocolRefusal {
  return {
    kind: 'refused',
    reason: 'kind-not-supported',
    detail: new UnknownShareProtocolError(protocol).message,
  }
}

/** The sentence that names a protocol nothing serves on one node, and why (for a refusal or a form). */
export function unservedOnNodeDetail(protocol: string, nodeId: string, cause: string): string {
  return `no ${protocol} client on node "${nodeId}": ${cause}`
}

/** The backend for `protocol`, or the typed refusal that names it. */
export function backendOrRefusal(
  registry: ShareBackendRegistry,
  protocol: string,
): ShareBackend | UnservedProtocolRefusal {
  try {
    return registry.resolve(protocol)
  } catch (err) {
    if (err instanceof UnknownShareProtocolError) return unservedProtocolRefusal(protocol)
    throw err
  }
}

export interface ShareBackendRegistry {
  /** The protocols a backend serves, in registration order. */
  protocols(): readonly NetShareProtocol[]
  /** Throws `UnknownShareProtocolError` for a protocol nothing serves. */
  resolve(protocol: string): ShareBackend
  /** A client that became usable after start (a prepared SMB worker). */
  register(backend: ShareBackend): void
  /** A client that stopped being usable. */
  unregister(protocol: NetShareProtocol): void
}

export function createShareBackendRegistry(
  backends: readonly ShareBackend[] = [sftpShareBackend],
): ShareBackendRegistry {
  const byProtocol = new Map<NetShareProtocol, ShareBackend>(backends.map((b) => [b.protocol, b]))
  const resolve = (protocol: string): ShareBackend => {
    const parsed = NetShareProtocolSchema.safeParse(protocol)
    const backend = parsed.success ? byProtocol.get(parsed.data) : undefined
    if (backend === undefined) throw new UnknownShareProtocolError(protocol)
    return backend
  }
  return {
    protocols: () => NET_SHARE_PROTOCOLS.filter((p) => byProtocol.has(p)),
    resolve,
    register: (backend) => {
      byProtocol.set(backend.protocol, backend)
    },
    unregister: (protocol) => {
      byProtocol.delete(protocol)
    },
  }
}

export const shareBackends: ShareBackendRegistry = createShareBackendRegistry()

const TRAILING_STATUS = /\[([A-Z][A-Z0-9_]+)\]$/

/**
 * What a log line about a refused operation carries: the reason, the worker's detail (already
 * scrubbed of the password, and here of the path of a copy left behind) and the status it closes with (`LOGON_FAILURE`, `WORKER_IMPORT`, ...).
 */
export function refusalLogMeta(result: {
  readonly reason?: string
  readonly detail?: string
}): Readonly<Record<string, string>> {
  const detail = result.detail ?? ''
  const status = TRAILING_STATUS.exec(detail)?.[1]
  return {
    reason: result.reason ?? 'refused',
    ...(detail === '' ? {} : { detail: withoutLeftoverPaths(detail) }),
    ...(status === undefined ? {} : { status }),
  }
}
