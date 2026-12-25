/** The settings of one widget. They reach the draft together, with "Done". */
import type { DashboardWidget } from '@dominevo/types/client'
import { DeviceValuePicker, FormField, Select } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WidgetOptions } from '../model/draft'
import type { GridSize } from '../model/layout'
import { coreWidgetOf } from '../widgets/registry'
import { CamerasField } from './CamerasField'
import { coreOfferOf } from './offers'
import { SettingsDialog } from './SettingsDialog'
import { type OptionTabsProps, useOptionTabs } from './use-option-tabs'
import { WidgetFields, type WidgetFieldsProps } from './WidgetFields'
import { withSetting } from './widget-options'

export interface WidgetContent {
  readonly config: DashboardWidget['config']
  readonly devices: readonly number[]
  readonly options: WidgetOptions
}

export interface WidgetChange extends WidgetContent {
  readonly size: GridSize
}

const sizeKey = ({ w, h }: GridSize): string => `${w}x${h}`

export interface WidgetSettingsProps extends OptionTabsProps {
  readonly name: string
  readonly size: GridSize
  /** The columns of its section: a wider size does not fit. */
  readonly columns: number
  readonly onDone: (change: WidgetChange) => void
  readonly onClose: () => void
}

export function WidgetSettings(props: WidgetSettingsProps): ReactNode {
  const { widget, name, size, columns, editing, onDone, onClose } = props
  const { isAdmin } = editing
  const { t } = useTranslation()
  const { title, options, unfinished, tabs } = useOptionTabs(props)
  const [picked, setPicked] = useState(size)
  const [devices, setDevices] = useState(widget.devices)
  const [deviceId] = devices
  const [config, setConfig] = useState(widget.config)
  const setSetting: WidgetFieldsProps['onChange'] = (key, value) =>
    setConfig((old) => withSetting(old, key, value))

  const core = coreWidgetOf(widget)
  const offered = (core?.sizes ?? []).filter(({ w }) => w <= columns)
  // The one it was dragged to is a size like the others.
  const sizes = offered.some((one) => sizeKey(one) === sizeKey(size)) ? offered : [size, ...offered]
  const offer = coreOfferOf(widget.widgetId)

  const pickDevice = (next: number): void => {
    if (next === deviceId) return
    setDevices([next, ...devices.slice(1)])
    // A reading belongs to its device: the new one may not have it.
    setSetting('series', '')
  }

  const submit = (): void =>
    onDone({ config: withSetting(config, 'title', title.trim()), devices, options, size: picked })

  const icon = core?.icon ?? null
  const count = core?.devices ?? 'one'
  const content = (
    <>
      {count === 'many' && <CamerasField value={devices} onChange={setDevices} />}
      {count === 'one' && (
        <FormField label={t('dashboards.edit.settings.device')}>
          <DeviceValuePicker
            pick="device"
            clearable={false}
            value={deviceId === undefined ? null : { deviceId }}
            onChange={(next) => next !== null && pickDevice(next.deviceId)}
            {...(offer?.deviceTypes && { fixedTypes: offer.deviceTypes })}
            {...(offer?.excludeTypes && { excludeTypes: offer.excludeTypes })}
          />
        </FormField>
      )}
      <FormField label={t('dashboards.edit.settings.size')}>
        <Select
          aria-label={t('dashboards.edit.settings.size')}
          value={sizeKey(picked)}
          onChange={(event) =>
            setPicked(sizes.find((one) => sizeKey(one) === event.target.value) ?? picked)
          }
          options={sizes.map((one) => ({
            value: sizeKey(one),
            label: t('dashboards.edit.settings.cells', { w: one.w, h: one.h }),
          }))}
        />
      </FormField>
      <WidgetFields
        widget={{ ...widget, config, devices }}
        isAdmin={isAdmin}
        onChange={setSetting}
      />
    </>
  )
  return (
    <SettingsDialog
      name={name}
      onDone={submit}
      onClose={onClose}
      unfinished={count === 'many' && devices.length === 0 ? 'content' : unfinished}
      tabs={{
        content,
        ...tabs({
          hideTitle: core?.named !== false,
          title: true,
          icon,
          accent: icon !== null,
          device: isAdmin && count === 'one' && deviceId !== undefined,
        }),
      }}
    />
  )
}
