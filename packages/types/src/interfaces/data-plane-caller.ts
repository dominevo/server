import type { IncomingMessage } from 'node:http'
import {
  CALLER_CREDENTIAL_HEADER,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_FEATURE_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_OWN_SESSION_HEADER,
  CALLER_TICKET_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  SHARE_DEVICES_HEADER,
  SHARE_KIND_HEADER,
  SHARE_VIEW_KINDS,
  type ShareViewKind,
} from './addon-data-plane.js'

/**
 * Who a data-plane request is from, in three answers a plane must tell apart:
 *
 * - `person`: the hub verified a credential that acts for this user (a login session, or a token
 *   that user minted). `isAdmin` is what the CREDENTIAL holds.
 * - `link`: a share link. It is a bearer credential for one view of a few devices, held by whoever
 *   has the address. The user who minted it is NOT the caller, so it is never named here.
 * - `unknown`: the hub named nobody (a `public` plane), or what arrived is not whole. A plane that
 *   decides per person refuses it; it is never an empty user and never an administrator.
 */
export type DataPlaneCaller =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'link'
      readonly share: ShareViewKind
      readonly deviceIds: readonly number[]
    }
  | {
      readonly kind: 'person'
      readonly userId: string
      /** The label of the credential, for a log line; `null` when it has none. Never decide on it. */
      readonly username: string | null
      readonly isAdmin: boolean
      /** The personal device the credential is bound to; `null` for any other credential. */
      readonly deviceBinding: number | null
      /** They signed in themselves: not a token of theirs, a device credential or an account link. */
      readonly ownSession: boolean
      /**
       * The feature the plane declares, when the hub found this person's own session to hold it;
       * `null` for an administrator, for a token and for any other credential.
       */
      readonly feature: string | null
      /**
       * A ticket to read as this person while the request runs; `null` when the hub made none.
       * Never log it.
       */
      readonly ticket: string | null
    }

const UNKNOWN: DataPlaneCaller = { kind: 'unknown' }

/** `undefined`: absent. `null`: present and not usable. */
function decoded(value: string | string[] | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === '') return null
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function idsOf(value: string): readonly number[] | null {
  if (value === '') return []
  const parts = value.split(',')
  return parts.every((part) => /^\d+$/.test(part)) ? parts.map(Number) : null
}

/**
 * The caller of a data-plane request, read from what the HUB wrote on it. The headers can be
 * trusted here and nowhere else: the hub drops the client's copies on every path to a plane, and
 * the listener refuses a request that does not carry its secret. An addon asks this and never
 * reads such a header itself.
 */
export function dataPlaneCallerOf(req: Pick<IncomingMessage, 'headers'>): DataPlaneCaller {
  const { headers } = req
  const shareKind = headers[SHARE_KIND_HEADER]
  const shareDevices = headers[SHARE_DEVICES_HEADER]
  // Asked first: the hub also names the user who minted the link, who is not the one asking.
  if (shareKind !== undefined || shareDevices !== undefined) {
    const share = SHARE_VIEW_KINDS.find((kind) => kind === shareKind)
    const deviceIds = typeof shareDevices === 'string' ? idsOf(shareDevices) : null
    return share === undefined || deviceIds === null ? UNKNOWN : { kind: 'link', share, deviceIds }
  }
  const userId = decoded(headers[CALLER_USER_ID_HEADER])
  const admin = headers[CALLER_IS_ADMIN_HEADER]
  const binding = headers[CALLER_DEVICE_BINDING_HEADER]
  if (userId === undefined || userId === null || (admin !== '0' && admin !== '1')) return UNKNOWN
  if (binding !== undefined && (typeof binding !== 'string' || !/^\d+$/.test(binding))) {
    return UNKNOWN
  }
  return {
    kind: 'person',
    userId,
    username: decoded(headers[CALLER_USERNAME_HEADER]) ?? null,
    isAdmin: admin === '1',
    deviceBinding: binding === undefined ? null : Number(binding),
    ownSession: headers[CALLER_OWN_SESSION_HEADER] === '1',
    feature: decoded(headers[CALLER_FEATURE_HEADER]) ?? null,
    ticket: decoded(headers[CALLER_TICKET_HEADER]) ?? null,
  }
}

/**
 * The hub's key of the credential behind this request ({@link CALLER_CREDENTIAL_HEADER}); `null` when
 * the hub named nobody, or cannot tell this credential from another of the same person. Compare it, never log it.
 */
export function callerCredentialKeyOf(req: Pick<IncomingMessage, 'headers'>): string | null {
  const key = req.headers[CALLER_CREDENTIAL_HEADER]
  return typeof key === 'string' && key !== '' ? key : null
}
