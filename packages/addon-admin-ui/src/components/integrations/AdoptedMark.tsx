/**
 * The mark of a device the hub already holds, in every row of the Add device list: an "Adopted" badge
 * and, when the hub device is known, a link to it. An adopted row has no add action.
 */
import { Badge } from '@dominevo/ui-library'
import { devicePath } from '@dominevo/types'
import { Check } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

interface AdoptedMarkProps {
  /** The hub device this row is; null when the provider did not say which one. */
  readonly deviceId: number | null
  /** The name the device carries on the hub, when it differs from the row's. */
  readonly deviceName?: string | null
  /** Leaves the modal before the link navigates. */
  readonly onNavigate: () => void
}

/** A device's name lines with its mark: beside them, and under them on a phone, where both do not fit. */
export function NameWithMark({
  children,
  mark,
}: {
  readonly children: ReactNode
  readonly mark: ReactNode
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
      <div className="min-w-0 sm:flex-1">{children}</div>
      {mark}
    </div>
  )
}

export function AdoptedMark({ deviceId, deviceName, onNavigate }: AdoptedMarkProps): ReactElement {
  const { t } = useTranslation()
  return (
    <span className="inline-flex min-w-0 shrink-0 items-center gap-2" data-testid="adopted-mark">
      <Badge variant="success" size="sm" icon={<Check className="h-3 w-3" />}>
        {t('integrations.adoptAlready', 'Adopted')}
      </Badge>
      {deviceId !== null && (
        <Link
          to={devicePath(deviceId)}
          onClick={onNavigate}
          className="truncate text-caption text-primary-text hover:underline"
        >
          {deviceName ?? t('integrations.addDeviceModal.openDevice', 'Open device')}
        </Link>
      )}
    </span>
  )
}
