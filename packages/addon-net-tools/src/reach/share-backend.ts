import type {
  NetReachDoneResult,
  NetReachListResult,
  NetReachSignIn,
  NetReachSshTarget,
  NetShareProtocol,
} from '@dominevo/types'
import { NET_SHARE_PROTOCOLS, NetShareProtocolSchema } from '@dominevo/types'
import {
  type SftpFileStat,
  type SftpReadOpen,
  type SftpWriteOpen,
  sftpList,
  sftpOpenRead,
  sftpOpenWrite,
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
  openWrite(conn: ShareConnection, path: string): Promise<ShareWriteOpen>
  rename(conn: ShareConnection, from: string, to: string): Promise<NetReachDoneResult>
  remove(conn: ShareConnection, path: string): Promise<NetReachDoneResult>
}

export const sftpShareBackend: ShareBackend = {
  protocol: 'sftp',
  list: (c, path) => sftpList(c.target, c.signIn, path),
  stat: (c, path) => sftpStatFile(c.target, c.signIn, path),
  openRead: (c, path) => sftpOpenRead(c.target, c.signIn, path),
  openWrite: (c, path) => sftpOpenWrite(c.target, c.signIn, path),
  rename: (c, from, to) => sftpRename(c.target, c.signIn, from, to),
  remove: (c, path) => sftpRemove(c.target, c.signIn, path),
}

/** A protocol no backend serves: refused by name, never answered with `undefined`. */
export class UnknownShareProtocolError extends Error {
  constructor(readonly protocol: string) {
    super(`no share backend serves the protocol "${protocol}"`)
    this.name = 'UnknownShareProtocolError'
  }
}

export interface ShareBackendRegistry {
  /** The protocols a backend serves, in registration order. */
  protocols(): readonly NetShareProtocol[]
  /** Throws `UnknownShareProtocolError` for a protocol nothing serves. */
  resolve(protocol: string): ShareBackend
  /** A share stored without a protocol reads as `sftp`. */
  resolveForShare(share: { readonly protocol?: string | undefined }): ShareBackend
}

export const DEFAULT_SHARE_PROTOCOL: NetShareProtocol = 'sftp'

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
    resolveForShare: (share) => resolve(share.protocol ?? DEFAULT_SHARE_PROTOCOL),
  }
}

export const shareBackends: ShareBackendRegistry = createShareBackendRegistry()
