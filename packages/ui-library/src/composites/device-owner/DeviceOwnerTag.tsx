/**
 * Whose device this is, beside its name: the account that owns it (`DeviceInfo.ownerUserId`,
 * the owner relation device-manager keeps). The account is READ from that relation, never baked
 * into the device's stored name, so a renamed account or a reassigned device stays correct.
 *
 * The user list is an admin read. While it has not answered, when it is refused (a non-admin) or
 * when it does not name the owner, nothing is drawn: an unknown owner is not "no owner" (D315).
 */
import { User } from 'lucide-react'
import type { ReactElement } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useUserManagementListUsers } from '../../generated/system-hooks'
import { Badge } from '../../primitives/badge'

/**
 * Every owner badge on a page reads one cached user list: accounts change rarely, so a row never
 * refetches it. A refused read (a non-admin) is not retried.
 */
export const OWNER_USERS_STALE_MS: number = 5 * 60_000

/** The slice of a user the owner label reads. */
export interface DeviceOwnerUser {
  readonly id: string
  readonly username: string
  readonly displayName?: string | null
}

/** The account name people recognise: the display name when set, else the login name. */
export function deviceOwnerLabel(user: DeviceOwnerUser): string {
  const display = user.displayName?.trim() ?? ''
  return display !== '' ? display : user.username
}

/** The owning account's name, or null while it is not known (no owner, unanswered, refused). */
export function useDeviceOwnerName(ownerUserId: string | null | undefined): string | null {
  const owned = typeof ownerUserId === 'string' && ownerUserId !== ''
  const users = useUserManagementListUsers(undefined, {
    enabled: owned,
    staleTime: OWNER_USERS_STALE_MS,
    retry: false,
  })
  if (!owned || users.data === undefined) return null
  const owner = users.data.find((u) => u.id === ownerUserId)
  return owner === undefined ? null : deviceOwnerLabel(owner)
}

export interface DeviceOwnerTagProps {
  /** `DeviceInfo.ownerUserId`; absent or null = the device has no owner. */
  readonly ownerUserId: string | null | undefined
  readonly className?: string
}

/**
 * A small account badge for a device row or title. Draws nothing without a known owner, and an
 * unowned device asks nothing: a fleet row with no owner mounts no user-list read.
 */
export function DeviceOwnerTag({
  ownerUserId,
  className,
}: DeviceOwnerTagProps): ReactElement | null {
  if (typeof ownerUserId !== 'string' || ownerUserId === '') return null
  return <OwnedDeviceTag ownerUserId={ownerUserId} className={className} />
}

interface OwnedDeviceTagProps {
  readonly ownerUserId: string
  readonly className?: string | undefined
}

function OwnedDeviceTag({ ownerUserId, className }: OwnedDeviceTagProps): ReactElement | null {
  const t = useUiText()
  const name = useDeviceOwnerName(ownerUserId)
  if (name === null) return null
  return (
    <Badge
      variant="neutral"
      style="outline"
      size="sm"
      icon={<User aria-hidden="true" />}
      className={className}
      data-testid="device-owner-tag"
      title={t('uiLibrary.deviceOwner.title', 'Account: {{name}}', { name })}
    >
      {name}
    </Badge>
  )
}
