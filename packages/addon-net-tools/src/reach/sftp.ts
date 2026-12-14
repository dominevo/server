import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type {
  NetFileEntry,
  NetReachDoneResult,
  NetReachListResult,
  NetReachProbeResult,
  NetReachRefusal,
  NetReachSignIn,
  NetReachSshTarget,
  NetShareWriteMode,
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
function pathExists(
  sftp: Pick<SFTPWrapper, 'lstat'>,
  path: string,
): Promise<boolean | NetReachRefusal> {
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

type Done = Error | null | undefined
const failed = (err: Done): NetReachRefusal | null =>
  err !== undefined && err !== null ? sftpRefusal(err) : null

const sftpUnlink = (
  sftp: Pick<SFTPWrapper, 'unlink'>,
  path: string,
): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.unlink(path, (err) => resolve(failed(err))))
const sftpRmdir = (sftp: SFTPWrapper, path: string): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.rmdir(path, (err) => resolve(failed(err))))
const sftpLstat = (sftp: SFTPWrapper, path: string): Promise<Stats | NetReachRefusal> =>
  new Promise((resolve) =>
    sftp.lstat(path, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )
const sftpReaddir = (
  sftp: SFTPWrapper,
  path: string,
): Promise<readonly { readonly filename: string }[] | NetReachRefusal> =>
  new Promise((resolve) =>
    sftp.readdir(path, (err, list) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : list),
    ),
  )
const isStats = (value: Stats | NetReachRefusal): value is Stats => !('kind' in value)

/** A tree deeper than this is refused rather than walked: it is a loop or not a tree worth deleting blind. */
export const REMOVE_TREE_MAX_DEPTH = 64

/**
 * Read-only: walk the tree once and refuse when it is nested past the cap, BEFORE anything is
 * deleted, so a refusal never leaves a half-deleted tree. A link is not followed.
 */
async function checkTreeDepth(
  sftp: SFTPWrapper,
  path: string,
  depth = 0,
): Promise<NetReachRefusal | null> {
  if (depth > REMOVE_TREE_MAX_DEPTH)
    return {
      kind: 'refused',
      reason: 'failed',
      detail: `${posix.basename(path)} is nested deeper than ${REMOVE_TREE_MAX_DEPTH} folders; nothing was deleted`,
    }
  const stats = await sftpLstat(sftp, path)
  if (!isStats(stats)) return stats
  if (!stats.isDirectory()) return null
  const children = await sftpReaddir(sftp, path)
  if ('kind' in children) return children
  for (const child of children) {
    if (child.filename === '.' || child.filename === '..') continue
    const refusal = await checkTreeDepth(sftp, posix.join(path, child.filename), depth + 1)
    if (refusal !== null) return refusal
  }
  return null
}

/** Delete `path` and everything under it. A link is removed, never followed. */
async function removeTree(sftp: SFTPWrapper, path: string): Promise<NetReachRefusal | null> {
  const stats = await sftpLstat(sftp, path)
  if (!isStats(stats)) return stats
  if (!stats.isDirectory()) return sftpUnlink(sftp, path)
  const children = await sftpReaddir(sftp, path)
  if ('kind' in children) return children
  for (const child of children) {
    if (child.filename === '.' || child.filename === '..') continue
    const refusal = await removeTree(sftp, posix.join(path, child.filename))
    if (refusal !== null) return refusal
  }
  return sftpRmdir(sftp, path)
}

/**
 * Delete one file or one folder. A folder with content is refused by the server unless
 * `recursive`, which deletes the whole tree under it.
 */
export async function sftpRemove(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  options: { readonly recursive?: boolean } = {},
): Promise<NetReachDoneResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    if (options.recursive === true) {
      const tooDeep = await checkTreeDepth(session.sftp, path)
      if (tooDeep !== null) return tooDeep
      const refusal = await removeTree(session.sftp, path)
      return refusal ?? { kind: 'done' }
    }
    const stats = await sftpLstat(session.sftp, path)
    if (!isStats(stats)) return stats
    const refusal = stats.isDirectory()
      ? await sftpRmdir(session.sftp, path)
      : await sftpUnlink(session.sftp, path)
    return refusal ?? { kind: 'done' }
  } finally {
    session.client.end()
  }
}

/** Create one folder; refused `exists` when something already has the name. */
export async function sftpMkdir(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
): Promise<NetReachDoneResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    const exists = await pathExists(session.sftp, path)
    if (exists === true) return taken(path)
    if (exists !== false) return exists
    return await new Promise<NetReachDoneResult>((resolve) => {
      session.sftp.mkdir(path, (err) => resolve(failed(err) ?? { kind: 'done' }))
    })
  } finally {
    session.client.end()
  }
}

/** Reach the server, sign in and open the file channel, then hang up. */
export async function sftpProbe(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
): Promise<NetReachProbeResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  session.client.end()
  return { kind: 'reachable' }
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
       * Removes the file THIS write created, on the same session (so before `close`): the
       * `.part` beside the target, for both modes. After a swap that lost the
       * original and could not restore it, the `.part` is the only copy and is kept (`failed`).
       * A write whose `wx` open never succeeded created nothing: the path then belongs
       * to whoever won the race, and is left alone (`not-created`).
       */
      readonly discard: () => Promise<SftpDiscardResult>
      /**
       * Call once the stream has ended, before `close`. `create`: moves the finished `.part` to
       * the final name, refusing `exists` when it was taken meanwhile. `replace`: swaps it over the
       * target. On a refusal the caller `discard`s.
       */
      readonly commit: () => Promise<NetReachDoneResult>
      readonly close: () => void
    }
  | NetReachRefusal

/** The temporary name a `replace` write fills before it swaps in. */
export const partPathOf = (path: string): string => `${path}.part`

const refusalDetail = (refusal: NetReachRefusal): string =>
  refusal.reason === 'host-key-changed' ? 'host key changed' : refusal.detail

/** The file operations a swap needs; narrow so a spec can stand in for a server without posix-rename. */
export type SwapSftp = Pick<SFTPWrapper, 'ext_openssh_rename' | 'rename' | 'lstat' | 'unlink'>

/** How a swap ended, and whether the original is gone and both copies were kept. */
export interface SwapOutcome {
  readonly result: NetReachDoneResult
  /** True when the original is gone and could not be put back: `from` must be left where it is. */
  readonly bothCopiesKept: boolean
  /** The `.bak-<id>` that could not be removed after a successful swap: harmless, but named. */
  readonly leftover?: string
}

const renamed = (
  sftp: Pick<SFTPWrapper, 'rename'>,
  from: string,
  to: string,
): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.rename(from, to, (err) => resolve(failed(err))))

/**
 * Swap `from` over `to`: an atomic POSIX rename where the server has one. Otherwise the original
 * is MOVED aside (`<name>.bak-<id>`), `from` takes its place, and the aside copy is dropped; if
 * the second step fails the original is put back, so a failed commit never loses both copies.
 */
export async function renameOver(sftp: SwapSftp, from: string, to: string): Promise<SwapOutcome> {
  const atomic = await new Promise<NetReachRefusal | null>((resolve) => {
    // ssh2 throws, rather than calling back, when the server lacks the extension.
    try {
      sftp.ext_openssh_rename(from, to, (err) => resolve(failed(err)))
    } catch (err) {
      resolve(sftpRefusal(err instanceof Error ? err : new Error(String(err))))
    }
  })
  if (atomic === null) return { result: { kind: 'done' }, bothCopiesKept: false }
  const existing = await pathExists(sftp, to)
  if (existing !== true && existing !== false) return { result: existing, bothCopiesKept: false }
  if (existing === false) {
    const plain = await renamed(sftp, from, to)
    return { result: plain ?? { kind: 'done' }, bothCopiesKept: false }
  }
  const aside = `${to}.bak-${randomUUID().slice(0, 8)}`
  const moved = await renamed(sftp, to, aside)
  if (moved !== null) return { result: moved, bothCopiesKept: false }
  const swapped = await renamed(sftp, from, to)
  if (swapped === null) {
    const dropped = await sftpUnlink(sftp, aside)
    return {
      result: { kind: 'done' },
      bothCopiesKept: false,
      ...(dropped === null ? {} : { leftover: aside }),
    }
  }
  const restored = await renamed(sftp, aside, to)
  if (restored === null) return { result: swapped, bothCopiesKept: false }
  return {
    result: {
      kind: 'refused',
      reason: 'failed',
      detail: `${refusalDetail(swapped)}; the original is at ${aside} and the new copy at ${from}`,
    },
    bothCopiesKept: true,
  }
}

/**
 * Put a finished `create` copy in place WITHOUT overwriting: a name taken meanwhile is refused
 * `exists` and the other writer's file is never touched (the caller discards the `.part`).
 */
async function commitCreate(
  sftp: Pick<SFTPWrapper, 'lstat' | 'rename'>,
  from: string,
  to: string,
): Promise<NetReachDoneResult> {
  const exists = await pathExists(sftp, to)
  if (exists === true) return taken(to)
  if (exists !== false) return exists
  const moved = await renamed(sftp, from, to)
  if (moved === null) return { kind: 'done' }
  // A plain SFTP rename refuses an existing target: a name that appeared since the look is a clash.
  return (await pathExists(sftp, to)) === true ? taken(to) : moved
}

/**
 * Open a file for writing. Both modes fill `<name>.part` and `commit` puts it in place. `create`
 * refuses a taken name at open AND at commit and never overwrites; `replace` swaps it over the
 * target. A failed write, or a failed swap, leaves the original as it was (a server without posix-rename moves it aside and puts it
 * back); only when it cannot be put back are both copies kept, named in the refusal.
 */
export async function sftpOpenWrite(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  mode: NetShareWriteMode = 'create',
  onLeftover?: (path: string) => void,
): Promise<SftpWriteOpen> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  // Both modes fill `<name>.part`: the final name appears only at `commit`, so a write that dies
  // part-way never leaves a file there that looks finished.
  const written = partPathOf(path)
  const refuse = (refusal: NetReachRefusal): NetReachRefusal => {
    session.client.end()
    return refusal
  }
  const exists = await pathExists(session.sftp, path)
  if (mode === 'create' && exists !== false) return refuse(exists === true ? taken(path) : exists)
  if (mode === 'replace') {
    if (typeof exists === 'object') return refuse(exists)
    if (exists) {
      const stats = await sftpLstat(session.sftp, path)
      if (isStats(stats) && stats.isDirectory())
        return refuse({
          kind: 'refused',
          reason: 'failed',
          detail: `${posix.basename(path)} is a folder`,
        })
    }
  }
  // A `.part` left by an interrupted write is ours by name: clear it so `wx` can open.
  const stale = await pathExists(session.sftp, written)
  if (stale === true) {
    const cleared = await sftpUnlink(session.sftp, written)
    if (cleared !== null) return refuse(cleared)
  } else if (stale !== false) return refuse(stale)
  const stream = session.sftp.createWriteStream(written, { flags: 'wx' })
  // The `wx` open is the real test of the name: the look above can lose a race. Waiting for
  // it means a stream is handed out only once its file exists, and a lost race is a refusal
  // here instead of a write that fails later with nothing to say about whose file is there.
  let created = false
  let keepPart = false
  const failure = await new Promise<Error | null>((resolve) => {
    stream.once('open', () => {
      created = true
      resolve(null)
    })
    stream.once('error', resolve)
  })
  if (failure !== null) return refuse(sftpRefusal(failure))
  const closed = new Promise<void>((resolve) => stream.once('close', () => resolve()))
  return {
    kind: 'stream',
    stream,
    discard: async () => {
      if (!created) return { kind: 'not-created' }
      if (keepPart) return { kind: 'failed', detail: 'kept: the original is gone' }
      const err = await sftpUnlink(session.sftp, written)
      return err === null
        ? { kind: 'removed' }
        : {
            kind: 'failed',
            detail: err.reason === 'host-key-changed' ? 'host key changed' : err.detail,
          }
    },
    commit: async () => {
      // The handle must be closed before the server will move the file.
      await closed
      if (mode === 'create') return commitCreate(session.sftp, written, path)
      const swap = await renameOver(session.sftp, written, path)
      keepPart = swap.bothCopiesKept
      if (swap.leftover !== undefined) onLeftover?.(swap.leftover)
      return swap.result
    },
    close: () => session.client.end(),
  }
}
