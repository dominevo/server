import type {
  NetReachDoneResult,
  NetReachListResult,
  NetReachProbeResult,
  NetReachSignIn,
  NetReachSshTarget,
  NetShareProtocol,
  NetShareWriteMode,
} from '@dominevo/types'
import { NET_SHARE_PROTOCOLS, NetShareProtocolSchema } from '@dominevo/types'
import {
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

/** Where and as whom one operation connects. The host key pin stays inside `target`. */
export interface ShareConnection {
  readonly target: NetReachSshTarget
  readonly signIn: NetReachSignIn
}

export type ShareFileStat = SftpFileStat
export type ShareReadOpen = SftpReadOpen
export type ShareWriteOpen = SftpWriteOpen

/**
 * The file operations a share protocol offers, one connection per call. A
 * backend is stateless; bytes leave and enter as streams (they reach another
 * addon through `ctx.peerBytes`, D613).
 */
export interface ShareBackend {
  readonly protocol: NetShareProtocol
  list(conn: ShareConnection, path: string): Promise<NetReachListResult>
  stat(conn: ShareConnection, path: string): Promise<ShareFileStat>
  openRead(conn: ShareConnection, path: string): Promise<ShareReadOpen>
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

export const sftpShareBackend: ShareBackend = {
  protocol: 'sftp',
  list: (c, path) => sftpList(c.target, c.signIn, path),
  stat: (c, path) => sftpStatFile(c.target, c.signIn, path),
  openRead: (c, path) => sftpOpenRead(c.target, c.signIn, path),
  openWrite: (c, path, mode, onLeftover) =>
    sftpOpenWrite(c.target, c.signIn, path, mode, onLeftover),
  mkdir: (c, path) => sftpMkdir(c.target, c.signIn, path),
  rename: (c, from, to) => sftpRename(c.target, c.signIn, from, to),
  remove: (c, path, options) => sftpRemove(c.target, c.signIn, path, options),
  probe: (c) => sftpProbe(c.target, c.signIn),
}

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
  resolveForShare(share: { readonly protocol: string }): ShareBackend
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
    resolveForShare: (share) => resolve(share.protocol),
  }
}

export const shareBackends: ShareBackendRegistry = createShareBackendRegistry()
