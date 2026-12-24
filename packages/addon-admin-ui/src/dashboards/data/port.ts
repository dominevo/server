/**
 * Everything the dashboards app asks of the hub. The app talks to this port only, so it runs on the
 * fake one as on the hub.
 *
 * A method answers what the hub decided, an invalid document included: page and hub can be of
 * different versions, and the person must read why. It rejects when the call failed, and when somebody
 * else than the owner or an admin asks about sharing.
 */
import {
  type DashboardContent,
  DashboardContentSchema,
  type DashboardPage,
} from '@dominevo/types/client'

/** What the caller may do; an admin is an `owner` of every dashboard. */
export type DashboardAccess = 'owner' | 'edit' | 'view'

export type DashboardShareLevel = Exclude<DashboardAccess, 'owner'>

export type DashboardPageSummary = Pick<DashboardPage, 'id' | 'title' | 'icon'>

export interface DashboardSummary {
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly ownerUserId: string
  readonly access: DashboardAccess
  readonly revision: number
  readonly updatedAt: number
  readonly pages: readonly DashboardPageSummary[]
}

export interface Dashboard {
  readonly id: string
  readonly ownerUserId: string
  readonly access: DashboardAccess
  readonly revision: number
  readonly updatedAt: number
  readonly updatedBy: string
  readonly content: DashboardContent
}

export interface DashboardNotAllowed {
  readonly status: 'refused'
  readonly code: 'not-allowed'
}

export interface DashboardInvalid {
  readonly status: 'refused'
  readonly code: 'invalid'
  readonly message: string
}

export interface DashboardDevicesRefused {
  readonly status: 'refused'
  /** The caller cannot see the devices, or sees them without the right the widget opens. */
  readonly code: 'device-not-visible' | 'device-not-allowed'
  readonly deviceIds: readonly number[]
}

export type DashboardRefused = DashboardNotAllowed | DashboardInvalid | DashboardDevicesRefused

export interface DashboardSaved {
  readonly status: 'saved'
  readonly dashboard: Dashboard
}

/** Also the answer for a dashboard the caller may not open. */
export interface DashboardNotFound {
  readonly status: 'not-found'
}

/** Somebody saved after `baseRevision`: nothing was written. */
export interface DashboardConflict {
  readonly status: 'conflict'
  readonly current: Dashboard
}

export type DashboardReadAnswer =
  | { readonly status: 'ok'; readonly dashboard: Dashboard }
  | DashboardNotFound

export type DashboardCreateAnswer = DashboardSaved | DashboardInvalid | DashboardDevicesRefused

export type DashboardUpdateAnswer =
  | DashboardSaved
  | DashboardConflict
  | DashboardNotFound
  | DashboardRefused

export type DashboardDuplicateAnswer = DashboardSaved | DashboardNotFound

export type DashboardDeleteAnswer =
  | { readonly status: 'deleted' }
  | DashboardNotFound
  | DashboardNotAllowed

export interface DashboardUpdate {
  readonly id: string
  readonly baseRevision: number
  readonly content: DashboardContent
}

export interface DashboardDuplicate {
  readonly id: string
  readonly title: string
}

export interface DashboardGrant {
  readonly userId: string
  readonly level: DashboardShareLevel
  readonly grantedBy: string
  readonly grantedAt: number
}

export interface DashboardShare {
  readonly id: string
  readonly userId: string
  readonly level: DashboardShareLevel
}

export type DashboardUnshare = Omit<DashboardShare, 'level'>

export interface DashboardUnshared {
  /** False when there was no such grant. */
  readonly removed: boolean
}

export interface DashboardsPort {
  readonly list: () => Promise<readonly DashboardSummary[]>
  readonly get: (id: string) => Promise<DashboardReadAnswer>
  readonly create: (content: DashboardContent) => Promise<DashboardCreateAnswer>
  readonly update: (update: DashboardUpdate) => Promise<DashboardUpdateAnswer>
  /** The caller owns the copy, which leaves out the devices they cannot see on their own. */
  readonly duplicate: (copy: DashboardDuplicate) => Promise<DashboardDuplicateAnswer>
  readonly delete: (id: string) => Promise<DashboardDeleteAnswer>
  /** Sharing again with the same person replaces the level. */
  readonly share: (share: DashboardShare) => Promise<DashboardGrant>
  readonly unshare: (share: DashboardUnshare) => Promise<DashboardUnshared>
  readonly listGrants: (id: string) => Promise<readonly DashboardGrant[]>
}

/** Why the hub would refuse the document whatever is stored, by the rule the hub itself uses. */
export function documentRefusal(content: DashboardContent): DashboardInvalid | null {
  const parsed = DashboardContentSchema.safeParse(content)
  if (parsed.success) return null
  const message = parsed.error.issues.map((issue) => issue.message).join('; ')
  return { status: 'refused', code: 'invalid', message }
}
