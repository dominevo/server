import type { NetReachRefusal } from '@dominevo/types'
import type { SFTPWrapper, Stats } from 'ssh2'
import { detailOf, isStats, sftpRefusal } from './sftp-refusal.js'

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
  /** The old owner, the old group or everybody can still read the file. */
  readonly stillRead: boolean
}

/** Give the open copy at `path` the owner, then the mode. A mode that cannot be kept is a refusal. */
export async function carryIdentity(
  sftp: SFTPWrapper,
  path: string,
  handle: Buffer,
  want: Identity,
): Promise<CarriedIdentity | NetReachRefusal> {
  const made = await new Promise<Stats | NetReachRefusal>((resolve) =>
    sftp.fstat(handle, (err, stats) =>
      resolve(err !== undefined && err !== null ? sftpRefusal(err) : stats),
    ),
  )
  if (!isStats(made)) return made
  let groupKept = made.gid === want.gid
  let ownerKept = made.uid === want.uid && made.gid === want.gid
  if (!ownerKept) {
    ownerKept = (await attempt((done) => sftp.fchown(handle, want.uid, want.gid, done))) === null
    // An account that may not give a file away may still put it in a group it belongs to.
    if (!ownerKept && !groupKept)
      groupKept = (await attempt((done) => sftp.fchown(handle, made.uid, want.gid, done))) === null
  }
  // Under another owner the set-id bits would grant something new: dropped, as the kernel does on a write.
  const mode = want.mode & (ownerKept ? 0o7777 : 0o777)
  const byHandle = await attempt((done) => sftp.fchmod(handle, mode, done))
  // A server may not know the call on an open file, only the one on a path.
  const moded = byHandle && (await attempt((done) => sftp.chmod(path, mode, done)))
  if (moded !== null && (made.mode & 0o7777) !== mode)
    return {
      kind: 'refused',
      reason: 'failed',
      detail: `the file mode could not be kept (${detailOf(moded)}); nothing was changed`,
    }
  const stillRead =
    ownerKept ||
    made.uid === want.uid ||
    (groupKept && (mode & READ_GROUP) !== 0) ||
    (mode & READ_OTHERS) !== 0
  return { ownerKept, stillRead }
}
