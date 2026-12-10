/**
 * The pickers the scene rows share: cameras, and the zones of the chosen
 * cameras. Used by the detection and parked-object rows, so all read and behave
 * the same.
 */

import {
  DeviceValuePicker,
  SelectorInlineList,
  type SelectorOption,
  deviceIdsOf,
  pickedFromDeviceIds,
  useZonesListZones,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useSelectorLabels } from '../../../lib/use-selector-labels'
import type { AutomationDevice } from '../automation/automation-data'
import { CAMERA_TYPES } from './build-device-filters'

const FIELD_LABEL = 'text-xs text-foreground-subtle'

export function FieldLabel({ children }: { readonly children: string }) {
  return <span className={FIELD_LABEL}>{children}</span>
}

export interface CameraPickerProps {
  readonly selected: readonly number[]
  readonly onChange: (next: readonly number[]) => void
}

/** The chosen cameras, picked with the common device picker. */
export function CameraPicker({ selected, onChange }: CameraPickerProps) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1">
      <FieldLabel>{t('flow.scene.cameras', 'Cameras')}</FieldLabel>
      <DeviceValuePicker
        multiple
        pick="device"
        noun="camera"
        fixedTypes={CAMERA_TYPES}
        recentKey="build-cameras"
        value={pickedFromDeviceIds(selected)}
        testId="scene-cameras"
        onChange={(next) => onChange(deviceIdsOf(next))}
      />
    </div>
  )
}

interface CameraZonesProps {
  readonly device: AutomationDevice | undefined
  readonly deviceId: number
  readonly selected: readonly string[]
  /** The new selection of the whole picker: this camera's zones changed, the others stay. */
  readonly onChange: (next: readonly string[]) => void
}

function CameraZones({ device, deviceId, selected, onChange }: CameraZonesProps) {
  const { t } = useTranslation()
  const labels = useSelectorLabels()
  const zones = useZonesListZones({ deviceId })
  if (zones.data === undefined || zones.data.length === 0) return null
  const name = device?.name ?? `#${String(deviceId)}`
  const options: readonly SelectorOption[] = zones.data.map((z) => ({ value: z.id, label: z.name }))
  const own = new Set(options.map((o) => o.value))
  return (
    <div className="space-y-1">
      <span className={FIELD_LABEL}>{name}</span>
      <SelectorInlineList
        kind="multi"
        label={t('flow.scene.zonesOf', 'Zones of {{camera}}', { camera: name })}
        options={options}
        value={selected.filter((id) => own.has(id))}
        onChange={(next) => onChange([...selected.filter((id) => !own.has(id)), ...next])}
        searchable={false}
        emptyMessage={t('selector.noOptions')}
        labels={labels}
      />
    </div>
  )
}

export interface ZonePickerProps {
  readonly devices: readonly AutomationDevice[]
  readonly deviceIds: readonly number[]
  readonly selected: readonly string[]
  /** Undefined means the whole scene. */
  readonly onChange: (next: readonly string[] | undefined) => void
}

/** The zones of every chosen camera. Choosing none means the whole scene. */
export function ZonePicker({ devices, deviceIds, selected, onChange }: ZonePickerProps) {
  const { t } = useTranslation()
  if (deviceIds.length === 0) return null
  const change = (next: readonly string[]): void => {
    onChange(next.length === 0 ? undefined : next)
  }
  return (
    <div className="space-y-1">
      <FieldLabel>{t('flow.scene.zones', 'Zones')}</FieldLabel>
      <div className="space-y-2">
        {deviceIds.map((id) => (
          <CameraZones
            key={id}
            device={devices.find((d) => d.id === id)}
            deviceId={id}
            selected={selected}
            onChange={change}
          />
        ))}
      </div>
      <p className={FIELD_LABEL}>
        {selected.length === 0
          ? t('flow.scene.wholeScene', 'None picked: the whole scene counts.')
          : t('flow.scene.zonesPicked', 'Only these zones count.')}
      </p>
    </div>
  )
}
