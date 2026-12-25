import { posix } from 'node:path'
import { Readable, type Writable } from 'node:stream'
import type {
  NetFileEntry,
  NetFileWritable,
  NetLostAccess,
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
import { alsoLeft } from './save-progress.js'
import { SFTP_DEADLINE_MS, withinDeadline } from './sftp-bounded.js'
import { type CarriedIdentity, carryIdentity } from './sftp-identity.js'
import { detailOf, isStats, sftpRefusal } from './sftp-refusal.js'
import { openPinnedSsh } from './ssh-connect.js'
import { type SwapOutcome, swapOver } from './swap-over.js'

export type { SwapOutcome } from './swap-over.js'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

function kindOfMode(mode: number | undefined): NetFileEntry['kind'] {
  if (mode === undefined) return 'other'
  const type = mode & S_IFMT
  if (type === S_IFDIR) return 'folder'
  if (type === S_IFREG) return 'file'
  if (type === S_IFLNK) return 'link'
  return 'other'
}

export function openSftp(client: Client): Promise<SFTPWrapper | NetReachRefusal> {
  return new Promise((resolve) => {
    client.sftp((err, sftp) => resolve(err !== undefined && err !== null ? sftpRefusal(err) : sftp))
  })
}

export const isRefusal = (value: SFTPWrapper | NetReachRefusal): value is NetReachRefusal =>
  'kind' in value && value.kind === 'refused'

/** An SFTP session over a pinned connection, or the refusal; the caller ends `client`. */
export async function openPinnedSftp(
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
  deadlineMs: number = SFTP_DEADLINE_MS,
): Promise<NetReachListResult> {
  const open = await openPinnedSsh(target, signIn)
  if (open.kind !== 'ready') return open
  const { client } = open
  const list = async (
    watch: (sftp: Pick<SFTPWrapper, 'once'>) => void,
  ): Promise<NetReachListResult> => {
    const sftp = await openSftp(client)
    if (isRefusal(sftp)) return sftp
    watch(sftp)
    return new Promise<NetReachListResult>((resolve) => {
      sftp.readdir(path, (err, list) => {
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
  }
  return withinDeadline(client, {
    deadlineMs,
    run: list,
    lost: (detail) => ({ kind: 'refused', reason: 'unreachable', detail }),
  })
}

/** What a look at a file also asks the server; each is one open and close, nothing is read or written. */
export interface FileAccessCheck {
  /** Refuse when the account may not read the file. */
  readonly read?: boolean
  /** Say whether the account may write it. */
  readonly write?: boolean
}

export type SftpFileStat =
  | {
      readonly kind: 'file'
      readonly name: string
      readonly size: number
      /** Epoch milliseconds; `null` when the server did not say. */
      readonly modifiedAt: number | null
      readonly writable: NetFileWritable
    }
  | NetReachRefusal

/** Epoch milliseconds of an SFTP time, which counts whole seconds. */
export const modifiedAtOf = (stats: Stats): number | null =>
  typeof stats.mtime === 'number' ? stats.mtime * 1000 : null

/** Open and close `path`; `null` when the server let it be opened. */
export function tryOpen(
  sftp: Pick<SFTPWrapper, 'open' | 'close'>,
  path: string,
  flags: 'r' | 'r+',
): Promise<NetReachRefusal | null> {
  return new Promise((resolve) => {
    sftp.open(path, flags, (err, handle) => {
      if (err !== undefined && err !== null) return resolve(sftpRefusal(err))
      sftp.close(handle, () => resolve(null))
    })
  })
}

/** Is `path` a regular file, how big and how old — asked BEFORE any byte is offered. */
export async function sftpStatFile(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  check: FileAccessCheck = {},
): Promise<SftpFileStat> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  try {
    const stats = await sftpStat(session.sftp, path)
    if (!isStats(stats)) return stats
    if (!stats.isFile())
      return { kind: 'refused', reason: 'not-a-file', detail: 'not a regular file' }
    if (check.read === true) {
      const refused = await tryOpen(session.sftp, path, 'r')
      if (refused !== null) return refused
    }
    const wrote = check.write === true ? await tryOpen(session.sftp, path, 'r+') : undefined
    return {
      kind: 'file',
      name: posix.basename(path),
      size: stats.size,
      modifiedAt: modifiedAtOf(stats),
      // Only a plain refusal of permission says "no": any other failure says nothing about the account.
      writable:
        wrote === undefined
          ? 'unknown'
          : wrote === null
            ? 'yes'
            : wrote.reason === 'denied'
              ? 'denied'
              : 'unknown',
    }
  } finally {
    session.client.end()
  }
}

/** Part of a file: `length` bytes from `start`. */
export interface ByteSpan {
  readonly start: number
  readonly length: number
}

export type SftpReadOpen =
  | {
      readonly kind: 'stream'
      readonly stream: Readable
      readonly close: () => void
    }
  | NetReachRefusal

/** Open one file, or a span of it, for reading. `close` ends the connection; call it on every exit. */
export async function sftpOpenRead(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  span?: ByteSpan,
): Promise<SftpReadOpen> {
  if (span?.length === 0) return { kind: 'stream', stream: Readable.from([]), close: () => {} }
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  return {
    kind: 'stream',
    stream: session.sftp.createReadStream(
      path,
      span === undefined ? {} : { start: span.start, end: span.start + span.length - 1 },
    ),
    close: () => session.client.end(),
  }
}

/** `true` when something exists at `path`; a refusal when the server could not say. */
export function pathExists(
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

export const sftpUnlink = (
  sftp: Pick<SFTPWrapper, 'unlink'>,
  path: string,
): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.unlink(path, (err) => resolve(failed(err))))
const sftpRmdir = (sftp: SFTPWrapper, path: string): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.rmdir(path, (err) => resolve(failed(err))))
export const sftpStat = (sftp: SFTPWrapper, path: string): Promise<Stats | NetReachRefusal> =>
  new Promise((resolve) =>
    sftp.stat(path, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )
export const sftpLstat = (sftp: SFTPWrapper, path: string): Promise<Stats | NetReachRefusal> =>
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
      /** Who read the file this write replaces and may not read the new one; `null`: nobody, or not known. */
      readonly lostAccess: NetLostAccess | null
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

/** The file operations a swap needs; narrow so a spec can stand in for a server without posix-rename. */
export type SwapSftp = Pick<SFTPWrapper, 'ext_openssh_rename' | 'rename' | 'lstat' | 'unlink'>

const renamed = (
  sftp: Pick<SFTPWrapper, 'rename'>,
  from: string,
  to: string,
): Promise<NetReachRefusal | null> =>
  new Promise((resolve) => sftp.rename(from, to, (err) => resolve(failed(err))))

/** Swap `from` over `to`: posix-rename where the server has it, else `swapOver`'s aside dance. */
export function renameOver(sftp: SwapSftp, from: string, to: string): Promise<SwapOutcome> {
  return swapOver(
    {
      atomic: (a, b) =>
        new Promise<NetReachRefusal | null>((resolve) => {
          // ssh2 throws, rather than calling back, when the server lacks the extension.
          try {
            sftp.ext_openssh_rename(a, b, (err) => resolve(failed(err)))
          } catch (err) {
            resolve(sftpRefusal(err instanceof Error ? err : new Error(String(err))))
          }
        }),
      rename: (a, b) => renamed(sftp, a, b),
      exists: (path) => pathExists(sftp, path),
      unlink: (path) => sftpUnlink(sftp, path),
    },
    from,
    to,
  )
}

/**
 * Put a finished `create` copy in place WITHOUT overwriting: a name taken meanwhile is refused
 * `exists` and the other writer's file is never touched (the caller discards the `.part`).
 */
export async function commitCreate(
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

/** Make the open copy the like of the file it replaces, or say why it must not take its place. */
async function keepIdentity(
  sftp: SFTPWrapper,
  path: string,
  handle: Buffer,
  replaced: Stats,
): Promise<CarriedIdentity | NetReachRefusal> {
  const carried = await carryIdentity(sftp, path, handle, replaced)
  if ('kind' in carried) return carried
  return carried.stillRead
    ? carried
    : {
        kind: 'refused',
        reason: 'denied',
        detail:
          'the file belongs to another account and this one cannot give the new file back: neither its owner nor its group could read it any more; nothing was changed',
        cause: 'owner-not-kept',
      }
}

/**
 * Open a file for writing. Both modes fill `<name>.part` and `commit` puts it in place. `create`
 * refuses a taken name at open AND at commit and never overwrites; `replace` swaps it over the
 * target. A failed write, or a failed swap, leaves the original as it was (a server without posix-rename moves it aside and puts it
 * back); only when it cannot be put back are both copies kept, named in the refusal.
 *
 * The new file takes the owner, group and mode of the one it replaces, before its first byte. An account that
 * may not give a file away gets a file of its own, without the set-id bits; when neither the
 * old owner, nor the old group, nor everybody could read that one, the write is refused `denied` instead.
 * When only one of them loses it the write goes on, and `lostAccess` names it.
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
  let replaced: Stats | null = null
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
      // Of the file itself: the bits of a link say nothing, and one that leads nowhere stands for no file.
      const file = await sftpStat(session.sftp, path)
      if (isStats(file)) replaced = file
      else if (file.reason !== 'not-found') return refuse(file)
    }
  }
  // A `.part` already there is not ours: never delete a file this run did not create.
  const stale = await pathExists(session.sftp, written)
  if (stale !== false) return refuse(stale === true ? taken(written) : stale)
  // The stream sets its mode on the file as soon as it is open; left out, that is 0666. A copy that stands
  // for a file is private until it carries that file's owner and mode.
  const stream = session.sftp.createWriteStream(written, {
    flags: 'wx',
    ...(replaced === null ? {} : { mode: 0o600 }),
  })
  // The `wx` open is the real test of the name: the look above can lose a race. Waiting for
  // it means a stream is handed out only once its file exists, and a lost race is a refusal
  // here instead of a write that fails later with nothing to say about whose file is there.
  let created = false
  let keepPart = false
  const opened = await new Promise<Buffer | Error>((resolve) => {
    stream.once('open', (handle: Buffer) => {
      created = true
      resolve(handle)
    })
    stream.once('error', resolve)
  })
  if (!Buffer.isBuffer(opened)) return refuse(sftpRefusal(opened))
  const carried =
    replaced === null ? null : await keepIdentity(session.sftp, written, opened, replaced)
  if (carried !== null && 'kind' in carried) {
    stream.on('error', () => undefined)
    stream.destroy()
    const kept = await sftpUnlink(session.sftp, written)
    return refuse(alsoLeft(carried, kept === null || kept.reason === 'not-found' ? null : written))
  }
  const closed = new Promise<void>((resolve) => stream.once('close', () => resolve()))
  return {
    kind: 'stream',
    stream,
    lostAccess: carried?.lostAccess ?? null,
    discard: async () => {
      if (!created) return { kind: 'not-created' }
      if (keepPart) return { kind: 'failed', detail: 'kept: the original is gone' }
      const err = await sftpUnlink(session.sftp, written)
      return err === null
        ? { kind: 'removed' }
        : {
            kind: 'failed',
            detail: detailOf(err),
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
