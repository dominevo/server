import type { IncomingMessage } from 'node:http'
import { CALLER_IS_ADMIN_HEADER, CALLER_USER_ID_HEADER, type CapCaller } from '@dominevo/types'

function header(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/**
 * Who a data-plane request is from: the user id and the admin flag the HUB wrote from the
 * verified credential (a client's own `x-dominevo-*` headers never reach a plane). `null`
 * when the hub wrote none — every plane refuses that by name, `no-caller`, before it reads
 * a record or a secret.
 */
export function callerOf(req: IncomingMessage): CapCaller | null {
  const raw = header(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  let userId: string
  try {
    userId = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (userId.length === 0) return null
  return { userId, isAdmin: header(req, CALLER_IS_ADMIN_HEADER) === '1' }
}
