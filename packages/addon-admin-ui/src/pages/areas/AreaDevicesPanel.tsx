/**
 * The devices of the selected area, or the Unassigned list, as one
 * `DeviceTable` with row selection and a bulk bar.
 *
 * Rows are top-level devices only: `setDeviceArea` cascades to every descendant
 * device server-side, so an accessory follows its parent and is never a row of
 * its own here. Assigning and removing are one-shot actions (not edits of a
 * form), so they write immediately.
 */
import type { Area } from '@dominevo/types'
import {
  Button,
  DeviceName,
  DeviceTable,
  Select,
  TEXT_HINT,
  TEXT_SECTION_LABEL,
  type DeviceNameFields,
} from '@dominevo/ui-library'
import { Plus, UserMinus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { parentChoices } from './area-model'

export interface AreaDevice {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly stableId: string
  readonly role: string | null
  readonly online: boolean
  readonly parentDeviceId: number | null
  readonly areaId: string | null
}

const nameFields = (device: AreaDevice): DeviceNameFields => ({
  id: device.id,
  name: device.name,
  type: device.type,
  stableId: device.stableId,
  parentDeviceId: device.parentDeviceId,
  location: null,
  role: device.role,
})

export interface AreaDevicesPanelProps {
  readonly areas: readonly Area[]
  /** `null` = the Unassigned list. */
  readonly area: Area | null
  /** Top-level devices of the whole fleet. */
  readonly devices: readonly AreaDevice[]
  readonly busy: boolean
  readonly loading: boolean
  readonly onAssign: (deviceIds: readonly number[], areaId: string | null) => void
  readonly onAddDevices: () => void
}

export function AreaDevicesPanel({
  areas,
  area,
  devices,
  busy,
  loading,
  onAssign,
  onAddDevices,
}: AreaDevicesPanelProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [target, setTarget] = useState('')
  const [visible, setVisible] = useState<readonly AreaDevice[] | null>(null)

  const rows = useMemo(
    () => devices.filter((d) => (area === null ? d.areaId === null : d.areaId === area.id)),
    [devices, area],
  )
  // Only what is drawn can be acted on: a selection that survived a filter change
  // must not move devices the operator can no longer see.
  const drawn = visible ?? rows
  const selectedIds = drawn.filter((d) => selected.has(String(d.id))).map((d) => d.id)
  const choices = useMemo(() => parentChoices(areas, null), [areas])
  const fields = useMemo(() => new Map(rows.map((d) => [d.id, nameFields(d)])), [rows])

  const clear = (): void => setSelected(new Set())
  const assign = (): void => {
    if (target.length === 0 || selectedIds.length === 0) return
    onAssign(selectedIds, target)
    clear()
    setTarget('')
  }
  const remove = (): void => {
    onAssign(selectedIds, null)
    clear()
  }

  return (
    <section
      className="space-y-2"
      aria-label={area?.name ?? t('areas.devices.unassigned', 'Unassigned devices')}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className={`${TEXT_SECTION_LABEL} min-w-0 flex-1 truncate`}>
          {area === null
            ? t('areas.devices.unassigned', 'Unassigned devices')
            : t('areas.devices.inArea', { name: area.name, defaultValue: 'Devices in {{name}}' })}
        </h2>
        {area !== null && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onAddDevices}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t('areas.devices.add', 'Add devices')}
          </Button>
        )}
      </header>
      <p className={TEXT_HINT}>
        {t(
          'areas.devices.hint',
          'Top-level devices only: accessories follow their parent. A parent area includes the devices of every area inside it.',
        )}
      </p>

      {selectedIds.length > 0 && (
        <div
          role="group"
          aria-label={t('areas.devices.bulk', 'Selected devices')}
          className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-2 py-1.5"
        >
          <span className="text-xs text-foreground">
            {t('areas.devices.selected', {
              count: selectedIds.length,
              defaultValue: '{{count}} selected',
            })}
          </span>
          {area === null ? (
            <>
              <Select
                aria-label={t('areas.devices.assignTo', 'Assign selected devices to')}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="w-auto min-w-[10rem]"
                options={[
                  { value: '', label: t('areas.devices.assignPlaceholder', 'Assign to…') },
                  ...choices,
                ]}
              />
              <Button size="sm" disabled={busy || target.length === 0} onClick={assign}>
                {t('areas.devices.assign', 'Assign')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={remove}>
              <UserMinus className="h-3.5 w-3.5" aria-hidden />
              {t('areas.devices.remove', 'Remove from area')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={clear}>
            {t('areas.devices.clear', 'Clear')}
          </Button>
        </div>
      )}

      <DeviceTable<AreaDevice>
        rows={rows}
        columns={['name', 'status', 'type']}
        onNavigate={navigate}
        selection={{
          selected,
          onChange: setSelected,
          rowLabel: (row) =>
            t('areas.devices.select', { name: row.name, defaultValue: 'Select {{name}}' }),
        }}
        onVisibleRowsChange={setVisible}
        renderName={(device) => {
          const f = fields.get(device.id)
          return f === undefined ? device.name : <DeviceName device={f} form="compact" />
        }}
        emptyMessage={
          loading
            ? t('common.loading', 'Loading…')
            : area === null
              ? t('areas.devices.everyDeviceHasArea', 'Every top-level device has an area.')
              : t('areas.devices.none', 'No device is assigned to this area.')
        }
      />
    </section>
  )
}
