/** Which cameras a widget is of: at least one, at most as many as a widget can hold. */
import { DeviceType } from '@dominevo/types'
import { DASHBOARD_BOUNDS } from '@dominevo/types/client'
import {
  DeviceScopeList,
  ErrorBox,
  FormField,
  fleetViewOf,
  useDeviceManagerListAll,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const MOST = DASHBOARD_BOUNDS.devicesPerWidget

export interface CamerasFieldProps {
  readonly value: readonly number[]
  readonly onChange: (deviceIds: number[]) => void
}

export function CamerasField({ value, onChange }: CamerasFieldProps): ReactNode {
  const { t } = useTranslation()
  // The hub answers with the devices the person may see, and no other.
  const query = useDeviceManagerListAll({ projection: 'slim' })
  const fleet = fleetViewOf(query)
  const cameras = (query.data ?? []).filter(({ type }) => type === DeviceType.Camera)
  return (
    <FormField label={t('dashboards.edit.settings.cameras')}>
      <DeviceScopeList
        devices={cameras}
        listState={fleet.state}
        fleet={fleet}
        value={value}
        onChange={(ids) => onChange(ids.slice(0, MOST))}
        {...(value.length >= MOST && {
          note: t('dashboards.edit.settings.noMore', { most: MOST }),
        })}
      />
      {value.length === 0 && (
        <ErrorBox variant="warning" message={t('dashboards.edit.settings.oneCamera')} />
      )}
    </FormField>
  )
}
