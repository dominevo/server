import { posix } from 'node:path'
import {
  NET_EDIT_MAX_BYTES,
  type NetReachRefusal,
  type NetReachSaveResult,
  type NetReachSignIn,
  type NetReachSshTarget,
} from '@dominevo/types'
import type { SFTPWrapper, Stats } from 'ssh2'
import { sha256Of } from '../shared/editable-text.js'
import { savePartPathOf } from './save-part.js'
import type { SaveTextRequest } from './share-backend.js'
import {
  commitCreate,
  isStats,
  modifiedAtOf,
  openPinnedSftp,
  pathExists,
  renameOver,
  sftpLstat,
  sftpRefusal,
  sftpStat,
  sftpUnlink,
} from './sftp.js'

/** As many links as a kernel follows before it calls the chain a loop. */
const MAX_LINKS = 40

const refused = (detail: string): NetReachRefusal => ({
  kind: 'refused',
  reason: 'failed',
  detail,
})

type Callback = (err: Error | null | undefined) => void
/** One SFTP call that answers nothing but success: `null`, or the refusal. */
const attempt = (run: (done: Callback) => void): Promise<NetReachRefusal | null> =>
  new Promise((resolve) =>
    run((err) => resolve(err === undefined || err === null ? null : sftpRefusal(err))),
  )

/** The file a path means once every link at its end is followed; a dangling link gives the missing name. */
async function followLinks(sftp: SFTPWrapper, path: string): Promise<string | NetReachRefusal> {
  let at = path
  for (let hop = 0; hop < MAX_LINKS; hop += 1) {
    const stats = await sftpLstat(sftp, at)
    if (!isStats(stats)) return stats.reason === 'not-found' ? at : stats
    if (!stats.isSymbolicLink()) return at
    const here = at
    const target = await new Promise<string | NetReachRefusal>((resolve) =>
      sftp.readlink(here, (err, to) =>
        resolve(err !== undefined && err !== null ? sftpRefusal(err) : to),
      ),
    )
    if (typeof target !== 'string') return target
    at = target.startsWith('/') ? target : `${posix.dirname(here)}/${target}`
  }
  return refused('too many links')
}

type Current =
  | { readonly kind: 'content'; readonly sha256: string; readonly stats: Stats }
  | { readonly kind: 'large'; readonly stats: Stats }
  | { readonly kind: 'gone' }
  | NetReachRefusal

/** What the file holds now, as a hash; a file over the edit limit is not read. */
async function readCurrent(sftp: SFTPWrapper, path: string): Promise<Current> {
  const stats = await sftpStat(sftp, path)
  if (!isStats(stats)) return stats.reason === 'not-found' ? { kind: 'gone' } : stats
  if (!stats.isFile())
    return { kind: 'refused', reason: 'not-a-file', detail: 'not a regular file' }
  if (stats.size > NET_EDIT_MAX_BYTES) return { kind: 'large', stats }
  const chunks: Buffer[] = []
  // One byte over the limit: a file that grew since the look is seen as too large, not cut.
  const stream = sftp.createReadStream(path, { start: 0, end: NET_EDIT_MAX_BYTES })
  // It can still fail after its last byte, when the connection ends before the file is closed.
  stream.on('error', () => undefined)
  try {
    for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  } catch (err) {
    return sftpRefusal(err instanceof Error ? err : new Error(String(err)))
  }
  const bytes = Buffer.concat(chunks)
  return bytes.length > NET_EDIT_MAX_BYTES
    ? { kind: 'large', stats }
    : { kind: 'content', sha256: sha256Of(bytes), stats }
}

const changed = (now: Exclude<Current, NetReachRefusal>): NetReachSaveResult => ({
  kind: 'changed',
  current:
    now.kind === 'gone'
      ? null
      : {
          sha256: now.kind === 'content' ? now.sha256 : null,
          size: now.stats.size,
          modifiedAt: modifiedAtOf(now.stats),
        },
})

/** The mode and owner a temporary copy must carry before it takes a file's place. */
type Identity = Pick<Stats, 'mode' | 'uid' | 'gid'>

/** Give the open copy the owner, then the mode. A mode that cannot be kept is a refusal. */
async function carryIdentity(
  sftp: SFTPWrapper,
  handle: Buffer,
  want: Identity,
): Promise<{ readonly ownerKept: boolean } | NetReachRefusal> {
  const made = await new Promise<Stats | NetReachRefusal>((resolve) =>
    sftp.fstat(handle, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )
  if (!isStats(made)) return made
  let ownerKept = made.uid === want.uid && made.gid === want.gid
  if (!ownerKept) {
    ownerKept = (await attempt((done) => sftp.fchown(handle, want.uid, want.gid, done))) === null
    // An account that may not give a file away may still put it in a group it belongs to.
    if (!ownerKept && made.gid !== want.gid)
      await attempt((done) => sftp.fchown(handle, made.uid, want.gid, done))
  }
  // Under another owner the set-id bits would grant something new: dropped, as the kernel does on a write.
  const mode = want.mode & (ownerKept ? 0o7777 : 0o777)
  const moded = await attempt((done) => sftp.fchmod(handle, mode, done))
  if (moded !== null && (made.mode & 0o7777) !== mode)
    return refused(`the file mode could not be kept (${detailOf(moded)}); nothing was changed`)
  return { ownerKept }
}

const detailOf = (refusal: NetReachRefusal): string =>
  refusal.reason === 'host-key-changed' ? 'host key changed' : refusal.detail

/** Write a temporary copy beside `target`. A failure removes it. */
async function stage(
  sftp: SFTPWrapper,
  target: string,
  content: Buffer,
  like: Identity | null,
): Promise<{ readonly part: string; readonly ownerKept: boolean | null } | NetReachRefusal> {
  const part = savePartPathOf(target)
  // Private until it carries the mode of the file it stands for; a new file takes the server's default.
  const handle = await new Promise<Buffer | NetReachRefusal>((resolve) =>
    sftp.open(part, 'wx', like === null ? {} : { mode: 0o600 }, (err, opened) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : opened),
    ),
  )
  if (!Buffer.isBuffer(handle)) return handle
  const wrote = await attempt((done) => sftp.write(handle, content, 0, content.length, 0, done))
  const carried = wrote ?? (like === null ? null : await carryIdentity(sftp, handle, like))
  const closed = await attempt((done) => sftp.close(handle, done))
  const failure = carried !== null && 'kind' in carried ? carried : closed
  if (failure !== null) {
    await sftpUnlink(sftp, part)
    return failure
  }
  return { part, ownerKept: carried !== null && 'ownerKept' in carried ? carried.ownerKept : null }
}

async function savedAt(
  sftp: SFTPWrapper,
  path: string,
  name: string,
  content: Buffer,
  ownerKept: boolean | null,
): Promise<NetReachSaveResult> {
  const stats = await sftpStat(sftp, path)
  return {
    kind: 'saved',
    name,
    sha256: sha256Of(content),
    size: content.length,
    modifiedAt: isStats(stats) ? modifiedAtOf(stats) : null,
    ownerKept,
  }
}

async function replaceText(
  sftp: SFTPWrapper,
  path: string,
  content: Buffer,
  expectSha256: string,
  onLeftover: (path: string) => void,
): Promise<NetReachSaveResult> {
  const target = await followLinks(sftp, path)
  if (typeof target !== 'string') return target
  const name = posix.basename(path)
  const before = await readCurrent(sftp, target)
  if (before.kind === 'refused') return before
  if (before.kind !== 'content') return changed(before)
  // The same save again, after an answer that was lost: it is already done.
  if (before.sha256 === sha256Of(content)) return savedAt(sftp, target, name, content, true)
  if (before.sha256 !== expectSha256) return changed(before)
  const staged = await stage(sftp, target, content, before.stats)
  if ('kind' in staged) return staged
  // Asked again right before the swap: what is left of the window is one rename.
  const now = await readCurrent(sftp, target)
  if (now.kind !== 'content' || now.sha256 !== expectSha256) {
    await sftpUnlink(sftp, staged.part)
    return now.kind === 'refused' ? now : changed(now)
  }
  const swap = await renameOver(sftp, staged.part, target)
  if (swap.leftover !== undefined) onLeftover(swap.leftover)
  if (swap.result.kind === 'refused') {
    if (!swap.bothCopiesKept) await sftpUnlink(sftp, staged.part)
    return swap.result
  }
  return savedAt(sftp, target, name, content, staged.ownerKept)
}

async function createText(
  sftp: SFTPWrapper,
  path: string,
  content: Buffer,
  likePath: string | undefined,
): Promise<NetReachSaveResult> {
  const taken = await pathExists(sftp, path)
  if (taken !== false)
    return taken === true
      ? { kind: 'refused', reason: 'exists', detail: `${posix.basename(path)} already exists` }
      : taken
  // A copy is as private as the file it copies.
  const like = likePath === undefined ? null : await sftpStat(sftp, likePath)
  const staged = await stage(sftp, path, content, like !== null && isStats(like) ? like : null)
  if ('kind' in staged) return staged
  const placed = await commitCreate(sftp, staged.part, path)
  if (placed.kind === 'refused') {
    await sftpUnlink(sftp, staged.part)
    return placed
  }
  return savedAt(sftp, path, posix.basename(path), content, null)
}

/** Save a text over SFTP: see `ShareBackend.saveText` for what each guard promises. */
export async function sftpSaveText(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  path: string,
  request: SaveTextRequest,
): Promise<NetReachSaveResult> {
  const session = await openPinnedSftp(target, signIn)
  if ('kind' in session) return session
  const { sftp, client } = session
  try {
    const { content, guard } = request
    return guard.mode === 'replace'
      ? await replaceText(sftp, path, content, guard.expectSha256, request.onLeftover)
      : await createText(sftp, path, content, guard.likePath)
  } finally {
    client.end()
  }
}
