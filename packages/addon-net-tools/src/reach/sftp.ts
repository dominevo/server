import { posix } from 'node:path'
import type { Readable } from 'node:stream'
import type {
  NetFileEntry,
  NetReachListResult,
  NetReachRefusal,
  NetReachSignIn,
  NetReachSshTarget,
} from '@dominevo/types'
import type { Client, SFTPWrapper, Stats } from 'ssh2'
import { openPinnedSsh } from './ssh-connect.js'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000
/** SSH_FX_NO_SUCH_FILE. */
const SFTP_NO_SUCH_FILE = 2

function kindOfMode(mode: number | undefined): NetFileEntry['kind'] {
  if (mode === undefined) return 'other'
  const type = mode & S_IFMT
  if (type === S_IFDIR) return 'folder'
  if (type === S_IFREG) return 'file'
  if (type === S_IFLNK) return 'link'
  return 'other'
}

function sftpRefusal(err: Error): NetReachRefusal {
  const notFound = 'code' in err && err.code === SFTP_NO_SUCH_FILE
  return notFound
    ? { kind: 'refused', reason: 'not-found', detail: 'no such file or folder' }
    : { kind: 'refused', reason: 'failed', detail: err.message }
}

function openSftp(client: Client): Promise<SFTPWrapper | NetReachRefusal> {
  return new Promise((resolve) => {
    client.sftp((err, sftp) => resolve(err !== undefined && err !== null ? sftpRefusal(err) : sftp))
  })
}

const isRefusal = (value: SFTPWrapper | NetReachRefusal): value is NetReachRefusal =>
  'kind' in value && value.kind === 'refused'

/** An SFTP session over a pinned connection, or the refusal; the caller ends `client`. */
async function openPinnedSftp(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
): Promise<{ readonly client: Client; readonly sftp: SFTPWrapper } | NetReachRefusal> {
  const open = await openPinnedSsh(target, signIn)
  if (open.kind !== 'ready') return open
  const sftp = await openSftp(open.client)
  if (isRefusal(sftp)) {
    open.client.end()
    return sftp
  }
  return { client: open.client, sftp }
}

export async function sftpList(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<NetReachListResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    return await new Promise<NetReachListResult>((resolve) => {
      session.sftp.readdir(path, (err, list) => {
        if (err !== undefined && err !== null) return resolve(sftpRefusal(err))
        const entries: NetFileEntry[] = list.map((item) => ({
          name: item.filename,
          kind: kindOfMode(item.attrs.mode),
          size: typeof item.attrs.size === 'number' ? item.attrs.size : null,
          modifiedAt: typeof item.attrs.mtime === 'number' ? item.attrs.mtime * 1000 : null,
        }))
        resolve({ kind: 'listed', path, entries })
      })
    })
  } finally {
    session.client.end()
  }
}

export type SftpFileStat =
  | { readonly kind: 'file'; readonly name: string; readonly size: number }
  | NetReachRefusal

/** Is `path` a regular file, and how big — asked BEFORE any byte is offered. */
export async function sftpStatFile(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<SftpFileStat> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    return await new Promise<SftpFileStat>((resolve) => {
      session.sftp.stat(path, (err, stats: Stats) => {
        if (err !== undefined && err !== null) return resolve(sftpRefusal(err))
        if (!stats.isFile())
          return resolve({
            kind: 'refused',
            reason: 'not-a-file',
            detail: 'not a regular file',
          })
        resolve({ kind: 'file', name: posix.basename(path), size: stats.size })
      })
    })
  } finally {
    session.client.end()
  }
}

export type SftpReadOpen =
  | {
      readonly kind: 'stream'
      readonly stream: Readable
      readonly close: () => void
    }
  | NetReachRefusal

/** Open one file for reading. `close` ends the connection; call it on every exit. */
export async function sftpOpenRead(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<SftpReadOpen> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  return {
    kind: 'stream',
    stream: session.sftp.createReadStream(path),
    close: () => session.client.end(),
  }
}
