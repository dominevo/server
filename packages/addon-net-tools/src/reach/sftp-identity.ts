import type { NetLostAccess, NetReachRefusal } from '@dominevo/types'
import type { SFTPWrapper, Stats } from 'ssh2'
import { detailOf, isStats, sftpRefusal } from './sftp-refusal.js'

const READ_OWNER = 0o400
const READ_GROUP = 0o040
const READ_OTHERS = 0o004

type Callback = (err: Error | null | undefined) => void
/** One SFTP call that answers nothing but success: `null`, or the refusal. */
export const attempt = (run: (done: Callback) => void): Promise<NetReachRefusal | null> =>
  new Promise((resolve) =>
    run((err) => resolve(err === undefined || err === null ? null : sftpRefusal(err))),
  )

/** The mode and owner a temporary copy must carry before it takes a file's place. */
export type Identity = Pick<Stats, 'mode' | 'uid' | 'gid'>

export interface CarriedIdentity {
  readonly ownerKept: boolean
  readonly groupKept: boolean
  /** The old owner, the old group or everybody can still read the file. */
  readonly stillRead: boolean
  /** Who read the old file and may not read this one; `null`: nobody. */
  readonly lostAccess: NetLostAccess | null
}

/** The calls it takes to give an open file its owner and mode. */
export type IdentityCalls = Pick<SFTPWrapper, 'fstat' | 'lstat' | 'fchown' | 'fchmod' | 'chmod'>

const statHandle = (sftp: IdentityCalls, handle: Buffer): Promise<Stats | NetReachRefusal> =>
  new Promise((resolve) =>
    sftp.fstat(handle, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )

const modeNotKept = (why: string): NetReachRefusal => ({
  kind: 'refused',
  reason: 'failed',
  detail: `the file mode could not be kept (${why}); nothing was changed`,
  cause: 'mode-not-kept',
})

/**
 * Give the open file `mode`. A server may not know the call on an open file, only the one on a path:
 * the path must then name a regular file, and the open file must show the mode afterwards, or the
 * call went to something else.
 */
async function giveMode(
  sftp: IdentityCalls,
  path: string,
  handle: Buffer,
  mode: number,
): Promise<NetReachRefusal | null> {
  const byHandle = await attempt((done) => sftp.fchmod(handle, mode, done))
  if (byHandle === null) return null
  const has = async (): Promise<boolean> => {
    const stats = await statHandle(sftp, handle)
    return isStats(stats) && (stats.mode & 0o7777) === mode
  }
  if (await has()) return null
  const named = await new Promise<Stats | NetReachRefusal>((resolve) =>
    sftp.lstat(path, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )
  if (!isStats(named)) return modeNotKept(detailOf(named))
  if (!named.isFile()) return modeNotKept('the temporary copy is not a regular file any more')
  const byPath = await attempt((done) => sftp.chmod(path, mode, done))
  if (byPath !== null) return modeNotKept(detailOf(byPath))
  return (await has()) ? null : modeNotKept('the server took the mode and did not set it')
}

function lostAccessOf(
  want: Identity,
  made: Identity,
  kept: Pick<CarriedIdentity, 'ownerKept' | 'groupKept'>,
): NetLostAccess | null {
  if ((want.mode & READ_OTHERS) !== 0) return null
  // The administrator reads every file, whoever owns it.
  const owner =
    !kept.ownerKept && made.uid !== want.uid && want.uid !== 0 && (want.mode & READ_OWNER) !== 0
  const group = !kept.groupKept && (want.mode & READ_GROUP) !== 0
  if (owner && group) return 'owner-and-group'
  return owner ? 'owner' : group ? 'group' : null
}

/** Give the open copy at `path` the owner, then the mode. A mode that cannot be kept is a refusal. */
export async function carryIdentity(
  sftp: IdentityCalls,
  path: string,
  handle: Buffer,
  want: Identity,
): Promise<CarriedIdentity | NetReachRefusal> {
  const made = await statHandle(sftp, handle)
  if (!isStats(made)) return made
  let groupKept = made.gid === want.gid
  let ownerKept = made.uid === want.uid && groupKept
  if (!ownerKept) {
    ownerKept = (await attempt((done) => sftp.fchown(handle, want.uid, want.gid, done))) === null
    // An account that may not give a file away may still put it in a group it belongs to.
    groupKept =
      ownerKept ||
      groupKept ||
      (await attempt((done) => sftp.fchown(handle, made.uid, want.gid, done))) === null
  }
  // Under another owner the set-id bits would grant something new: dropped, as the kernel does on a write.
  const mode = want.mode & (ownerKept ? 0o7777 : 0o777)
  const unmoded = await giveMode(sftp, path, handle, mode)
  if (unmoded !== null) return unmoded
  const stillRead =
    ownerKept ||
    made.uid === want.uid ||
    (groupKept && (mode & READ_GROUP) !== 0) ||
    (mode & READ_OTHERS) !== 0
  return {
    ownerKept,
    groupKept,
    stillRead,
    lostAccess: lostAccessOf(want, made, { ownerKept, groupKept }),
  }
}
