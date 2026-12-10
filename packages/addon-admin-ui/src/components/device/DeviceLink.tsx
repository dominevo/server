/**
 * A device's name as a link to its detail page. Every table row that names
 * ANOTHER device (a linked source, a power switch, a trigger, an action target)
 * paints it through this, so the name is always one click from the device.
 * With no id (a name that matches no device yet) it is the plain text.
 */
import { devicePath } from '@dominevo/types'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export interface DeviceLinkProps {
  readonly deviceId: number | null | undefined
  readonly children: ReactNode
  readonly className?: string
}

export function DeviceLink({ deviceId, children, className }: DeviceLinkProps): ReactNode {
  if (deviceId === null || deviceId === undefined) return <>{children}</>
  return (
    <Link
      to={devicePath(deviceId)}
      className={className ?? 'text-foreground hover:text-primary-text hover:underline'}
      data-testid={`device-link-${String(deviceId)}`}
    >
      {children}
    </Link>
  )
}
