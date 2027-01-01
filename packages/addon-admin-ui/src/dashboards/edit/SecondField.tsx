/** The second value of a tile of a device: what another device says, under its name in one cell. */
import { DeviceValuePicker, FormField } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface SecondFieldProps {
  /** `null`: none. */
  readonly deviceId: number | null
  readonly onChange: (deviceId: number | null) => void
}

export function SecondField({ deviceId, onChange }: SecondFieldProps): ReactNode {
  const { t } = useTranslation()
  return (
    <FormField
      label={t('dashboards.edit.second.label')}
      description={t('dashboards.edit.second.help')}
    >
      <DeviceValuePicker
        pick="device"
        clearable
        value={deviceId === null ? null : { deviceId }}
        onChange={(next) => onChange(next === null ? null : next.deviceId)}
      />
    </FormField>
  )
}
