/**
 * The first column both directions of the linked-devices table share: the
 * device's name, its integration · room line, and whatever notes the row adds
 * (an orphaned opt-in, a source health, a camera's unreadable slot).
 */
import type { ReactNode } from 'react'
import { DeviceLink } from '../../DeviceLink'

export interface LinkedNameCellProps {
  readonly name: string | null
  readonly deviceId: number
  readonly detail: string | null
  readonly children?: ReactNode
}

export function LinkedNameCell({
  name,
  deviceId,
  detail,
  children,
}: LinkedNameCellProps): ReactNode {
  return (
    <div className="flex flex-col min-w-0">
      <span className="break-words text-xs sm:truncate">
        <DeviceLink deviceId={deviceId > 0 ? deviceId : null}>{name ?? `#${deviceId}`}</DeviceLink>
      </span>
      {detail !== null && (
        <span className="truncate text-caption text-foreground-subtle">{detail}</span>
      )}
      {children}
    </div>
  )
}
