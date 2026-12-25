import type { NetReachRefusal } from '@dominevo/types'
import type { Stats } from 'ssh2'

/** SSH_FX_NO_SUCH_FILE. */
const SFTP_NO_SUCH_FILE = 2
/** SSH_FX_PERMISSION_DENIED. */
const SFTP_PERMISSION_DENIED = 3

export function sftpRefusal(err: Error): NetReachRefusal {
  const code = 'code' in err ? err.code : undefined
  if (code === SFTP_NO_SUCH_FILE)
    return { kind: 'refused', reason: 'not-found', detail: 'no such file or folder' }
  return {
    kind: 'refused',
    reason: code === SFTP_PERMISSION_DENIED ? 'denied' : 'failed',
    detail: err.message,
  }
}

export const isStats = (value: Stats | NetReachRefusal): value is Stats => !('kind' in value)

export const detailOf = (refusal: NetReachRefusal): string =>
  refusal.reason === 'host-key-changed' ? 'host key changed' : refusal.detail
