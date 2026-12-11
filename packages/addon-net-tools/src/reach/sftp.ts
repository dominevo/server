import { posix } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type {
  NetFileEntry,
  NetReachDoneResult,
  NetReachListResult,
  NetReachRefusal,
  NetReachSignIn,
  NetReachSshTarget,
} from '@dominevo/types'
import type { Client, SFTPWrapper, Stats } from 'ssh2'
import { permissionsOfMode } from './permissions.js'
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
          permissions: permissionsOfMode(item.attrs.mode),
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

/** `true` when something exists at `path`; a refusal when the server could not say. */
function pathExists(sftp: SFTPWrapper, path: string): Promise<boolean | NetReachRefusal> {
  return new Promise((resolve) => {
    sftp.lstat(path, (err) => {
      if (err === undefined || err === null) return resolve(true)
      const refusal = sftpRefusal(err)
      resolve(refusal.reason === 'not-found' ? false : refusal)
    })
  })
}

const taken = (path: string): NetReachRefusal => ({
  kind: 'refused',
  reason: 'exists',
  detail: `${posix.basename(path)} already exists`,
})

/** Rename or move. The destination is checked first: SFTP rename may overwrite on some servers. */
export async function sftpRename(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  from: string,
  to: string,
): Promise<NetReachDoneResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    const exists = await pathExists(session.sftp, to)
    if (exists === true) return taken(to)
    if (exists !== false) return exists
    return await new Promise<NetReachDoneResult>((resolve) => {
      session.sftp.rename(from, to, (err) =>
        resolve(err !== undefined && err !== null ? sftpRefusal(err) : { kind: 'done' }),
      )
    })
  } finally {
    session.client.end()
  }
}

/** Delete one file or one EMPTY folder; a folder with content is refused by the server. */
export async function sftpRemove(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<NetReachDoneResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    return await new Promise<NetReachDoneResult>((resolve) => {
      session.sftp.lstat(path, (statErr, stats: Stats) => {
        if (statErr !== undefined && statErr !== null) return resolve(sftpRefusal(statErr))
        const done = (err: Error | null | undefined): void =>
          resolve(err !== undefined && err !== null ? sftpRefusal(err) : { kind: 'done' })
        if (stats.isDirectory()) session.sftp.rmdir(path, done)
        else session.sftp.unlink(path, done)
      })
    })
  } finally {
    session.client.end()
  }
}

/** What became of the file a write opened: gone, never ours to remove, or still there. */
export type SftpDiscardResult =
  | { readonly kind: 'removed' }
  | { readonly kind: 'not-created' }
  | { readonly kind: 'failed'; readonly detail: string }

export type SftpWriteOpen =
  | {
      readonly kind: 'stream'
      readonly stream: Writable
      /**
       * Removes the file THIS write created, on the same session (so before `close`).
       * A write whose `wx` open never succeeded created nothing: the path then belongs
       * to whoever won the race, and is left alone (`not-created`).
       */
      readonly discard: () => Promise<SftpDiscardResult>
      readonly close: () => void
    }
  | NetReachRefusal

/** Open a NEW file for writing (`wx`: the server refuses an existing path). */
export async function sftpOpenWrite(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<SftpWriteOpen> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  const exists = await pathExists(session.sftp, path)
  if (exists !== false) {
    session.client.end()
    return exists === true ? taken(path) : exists
  }
  const stream = session.sftp.createWriteStream(path, { flags: 'wx' })
  // The `wx` open is the real test of the name: the look above can lose a race. Waiting for
  // it means a stream is handed out only once its file exists, and a lost race is a refusal
  // here instead of a write that fails later with nothing to say about whose file is there.
  let created = false
  const failure = await new Promise<Error | null>((resolve) => {
    stream.once('open', () => {
      created = true
      resolve(null)
    })
    stream.once('error', resolve)
  })
  if (failure !== null) {
    session.client.end()
    return sftpRefusal(failure)
  }
  return {
    kind: 'stream',
    stream,
    discard: () =>
      new Promise((resolve) => {
        if (!created) {
          resolve({ kind: 'not-created' })
          return
        }
        session.sftp.unlink(path, (err) =>
          resolve(err ? { kind: 'failed', detail: err.message } : { kind: 'removed' }),
        )
      }),
    close: () => session.client.end(),
  }
}
