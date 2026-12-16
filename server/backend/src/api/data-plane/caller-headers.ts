/**
 * The hub's write of the caller headers on an HTTP data-plane request. The
 * client's copies are dropped first (it may forge any of them), then the
 * validated share scope and the verified caller are set. A caller whose
 * subject id is empty is stamped with nothing: an addon then sees no caller
 * and refuses by name, never a half-written identity.
 */
import type { IncomingHttpHeaders } from 'node:http'
import { SHARE_DEVICES_HEADER, SHARE_KIND_HEADER } from '@dominevo/server/system'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
} from '@dominevo/types'

export interface VerifiedCaller {
  readonly username: string | null
  readonly userId: string | null
  readonly isAdmin: boolean
  /** The personal device a device credential is bound to; absent for any other caller. */
  readonly deviceBinding?: number | null
}

const HUB_OWNED_HEADERS: ReadonlySet<string> = new Set([
  SHARE_KIND_HEADER,
  SHARE_DEVICES_HEADER,
  CALLER_USERNAME_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_DEVICE_BINDING_HEADER,
])

export function stampCallerHeaders(
  headers: IncomingHttpHeaders,
  shareHeaders: Readonly<Record<string, string>> | null,
  caller: VerifiedCaller,
): void {
  for (const name of Object.keys(headers)) {
    if (HUB_OWNED_HEADERS.has(name.toLowerCase())) delete headers[name]
  }
  if (shareHeaders !== null) Object.assign(headers, shareHeaders)
  if (caller.username !== null && caller.username !== '') {
    headers[CALLER_USERNAME_HEADER] = encodeURIComponent(caller.username)
  }
  if (caller.userId !== null && caller.userId !== '') {
    headers[CALLER_USER_ID_HEADER] = encodeURIComponent(caller.userId)
    headers[CALLER_IS_ADMIN_HEADER] = caller.isAdmin ? '1' : '0'
  }
  if (caller.deviceBinding !== undefined && caller.deviceBinding !== null) {
    headers[CALLER_DEVICE_BINDING_HEADER] = String(caller.deviceBinding)
  }
}
