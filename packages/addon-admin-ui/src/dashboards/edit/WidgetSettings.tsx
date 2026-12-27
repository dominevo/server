/** The settings of one widget. They reach the draft together, with "Done". */
import {
  type AutoWidgetId,
  readAutoList,
  readComputedValue,
  type ResolvedWidget,
} from '@dominevo/types'
import { autoWidgetOf, type DashboardWidget } from '@dominevo/types/client'
import { DeviceValuePicker, FormField, Select } from '@dominevo/ui-library'
import { type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageTilesContext } from '../data/page-tiles'
import type { WidgetOptions } from '../model/draft'
import type { GridSize } from '../model/layout'
import { largeSizesOf } from '../widgets/large/large-form'
import { coreWidgetOf } from '../widgets/registry'
import { autoName } from '../widgets/rule-texts'
import { AutoListFields } from './AutoListFields'
import { fittingSize } from './auto-draft'
import { CamerasField } from './CamerasField'
import { PeopleField } from './PeopleFields'
import { ComputedValueFields } from './ComputedValueFields'
import { coreOfferOf } from './offers'
import { SettingsDialog } from './SettingsDialog'
import { type OptionTabsProps, useOptionTabs } from './use-option-tabs'
import { storedValueOf } from './value-draft'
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

const fits = (auto: AutoWidgetId | null, config: DashboardWidget['config']): boolean =>
  auto === null || (auto === 'auto-list' ? readAutoList(config) : readComputedValue(config)).ok

const sizeKey = ({ w, h }: GridSize): string => `${w}x${h}`

export interface WidgetSettingsProps extends OptionTabsProps {
  readonly name: string
  readonly size: GridSize
  /** The columns of its section: a wider size does not fit. */
  readonly columns: number
  /** Not on the page yet: it starts at the size of what it shows. */
  readonly isNew?: boolean
  readonly onDone: (change: WidgetChange) => void
  readonly onClose: () => void
}

export function WidgetSettings(props: WidgetSettingsProps): ReactNode {
  const { widget, name, size, columns, editing, onDone, onClose } = props
  const { isAdmin } = editing
  const { t, i18n } = useTranslation()
  const [picked, setPicked] = useState(props.isNew === true ? null : size)
  const [devices, setDevices] = useState(widget.devices)
  const [deviceId] = devices
  const [config, setConfig] = useState(widget.config)
  const auto = autoWidgetOf(widget)
  const tiles = useContext(PageTilesContext)
  const [found, setFound] = useState<ResolvedWidget | null>(null)
  const cells = picked ?? fittingSize(found, columns) ?? size
  const ownName = autoName({ ...widget, config }, { t, language: i18n.language }) ?? props.ownName
  const { title, options, unfinished, tabs } = useOptionTabs({ ...props, ownName })
  const setSetting: WidgetFieldsProps['onChange'] = (key, value) =>
    setConfig((old) => withSetting(old, key, value))

  const core = coreWidgetOf(widget)
  const read = deviceId === undefined ? undefined : tiles?.tileOf(deviceId)
  // The sizes of its large control: only what the hub offers of the device can tell them.
  const large =
    widget.widgetId === 'device-tile' && read?.status === 'ok' ? largeSizesOf(read.tile) : []
  const own = core?.sizes ?? []
  const offered = [
    ...own,
    ...large.filter((one) => !own.some((other) => sizeKey(other) === sizeKey(one))),
  ].filter(({ w }) => w <= columns)
  // The one it was dragged to is a size like the others.
  const sizes = offered.some((one) => sizeKey(one) === sizeKey(cells))
    ? offered
    : [cells, ...offered]
  const offer = coreOfferOf(widget.widgetId)

  const pickDevice = (next: number): void => {
    if (next === deviceId) return
    setDevices([next, ...devices.slice(1)])
    // A reading belongs to its device: the new one may not have it.
    setSetting('series', '')
  }

  // What nobody touched stays as it is, also when a newer hub wrote it.
  const touched = config !== widget.config
  const stored = auto === 'computed-value' && touched ? storedValueOf(config) : config
  const submit = (): void =>
    onDone({ config: withSetting(stored, 'title', title.trim()), devices, options, size: cells })

  const icon = core && core.iconAt?.(cells) !== false ? core.icon : null
  const count = core?.devices ?? 'one'
  const autoFields = {
    callerId: editing.callerId,
    widget,
    config,
    isAdmin,
    onChange: setConfig,
    onAnswer: setFound,
  }
  const content = (
    <>
      {count === 'many' && <CamerasField value={devices} onChange={setDevices} />}
      {core !== undefined && widget.widgetId === 'people' && (
        <PeopleField value={devices} onChange={setDevices} />
      )}
      {count === 'one' && (
        <FormField label={t('dashboards.edit.settings.device')}>
          <DeviceValuePicker
            pick="device"
            clearable={false}
            value={deviceId === undefined ? null : { deviceId }}
            onChange={(next) => next !== null && pickDevice(next.deviceId)}
            {...(offer?.deviceTypes && { fixedTypes: offer.deviceTypes })}
            {...(offer?.excludeTypes && { excludeTypes: offer.excludeTypes })}
            {...(offer?.requires && { requires: offer.requires })}
          />
        </FormField>
      )}
      <FormField label={t('dashboards.edit.settings.size')}>
        <Select
          aria-label={t('dashboards.edit.settings.size')}
          value={sizeKey(cells)}
          onChange={(event) =>
            setPicked(sizes.find((one) => sizeKey(one) === event.target.value) ?? cells)
          }
          options={sizes.map((one) => ({
            value: sizeKey(one),
            label: t('dashboards.edit.settings.cells', { w: one.w, h: one.h }),
          }))}
        />
      </FormField>
      {auto === 'auto-list' && <AutoListFields {...autoFields} />}
      {auto === 'computed-value' && <ComputedValueFields {...autoFields} />}
      {auto === null && (
        <WidgetFields
          widget={{ ...widget, config, devices }}
          size={cells}
          callerId={editing.callerId}
          onChange={setSetting}
        />
      )}
    </>
  )
  const incomplete =
    (count === 'many' && devices.length === 0) ||
    ((touched || props.isNew === true) && !fits(auto, stored))
  return (
    <SettingsDialog
      name={name}
      onDone={submit}
      onClose={onClose}
      unfinished={incomplete ? 'content' : unfinished}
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
