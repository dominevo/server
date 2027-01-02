/** The settings of one widget. They reach the draft together, with "Done". */
import {
  type AutoWidgetId,
  type ResolvedWidget,
  readAutoList,
  readComputedValue,
} from '@dominevo/types'
import { autoWidgetOf, type DashboardWidget, secondDeviceOf } from '@dominevo/types/client'
import { FormField, Select } from '@dominevo/ui-library'
import { type ReactNode, useContext, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { DemoContext } from '../data/demo'
import { PageTilesContext } from '../data/page-tiles'
import type { WidgetOptions, WidgetSecond } from '../model/draft'
import type { GridSize } from '../model/layout'
import { canHaveStyle } from '../model/style-sizes'
import { becoming } from '../model/style-subject'
import { CameraWidget } from '../widgets/CameraWidget'
import { EnergyWidget } from '../widgets/EnergyWidget'
import { type CoreWidgetDefinition, coreWidgetOf } from '../widgets/registry'
import { autoName } from '../widgets/rule-texts'
import type { ScaleOfTile } from '../widgets/style/use-widget-scale'
import { AutoListFields } from './AutoListFields'
import { fittingSize } from './auto-draft'
import { CamerasField } from './CamerasField'
import { ComputedValueFields } from './ComputedValueFields'
import { OneDevicePicker } from './OneDevicePicker'
import { coreOfferOf } from './offers'
import { PeopleField } from './PeopleFields'
import { SettingsDialog } from './SettingsDialog'
import { SecondField } from './SecondField'
import { type StyleChoice, StyleField } from './StyleField'
import { StylePreview } from './StylePreview'
import { type OptionTabsProps, useOptionTabs } from './use-option-tabs'
import { useStyleDraft } from './use-style-draft'
import { storedValueOf } from './value-draft'
import { WidgetFields, type WidgetFieldsProps } from './WidgetFields'
import { withSetting, withStyle } from './widget-options'

export interface WidgetContent {
  readonly config: DashboardWidget['config']
  readonly devices: readonly number[]
  readonly options: WidgetOptions
}

export interface WidgetChange extends WidgetContent {
  /** The style makes it another widget. */
  readonly becomes?: string
  readonly size: GridSize
  /** The sizes of its style, when that was chosen now: it is refitted on every page size. */
  readonly sizes?: readonly GridSize[]
  /** Its second value, when that was changed: `null` takes it off. */
  readonly second?: WidgetSecond | null
}

/** For a widget that can have a style. */
export interface WidgetStyling {
  readonly scaleOf: ScaleOfTile
  /** The width of a cell of the page; `null` = not measured. */
  readonly cellPx: number | null
  /** Another device was picked: its tile is needed to draw it. */
  readonly onDevice: (deviceId: number) => void
}

const NO_SCALE: ScaleOfTile = () => null

const fits = (auto: AutoWidgetId | null, config: DashboardWidget['config']): boolean =>
  auto === null || (auto === 'auto-list' ? readAutoList(config) : readComputedValue(config)).ok

/** Which icon it draws in a style at a size, for the setting of it. */
function iconSettingOf(
  core: CoreWidgetDefinition,
  style: StyleChoice,
  size: GridSize,
): CoreWidgetDefinition['icon'] {
  if (style === 'now') return core.iconAt?.(size) === false ? null : core.icon
  // The card has a drawing of its own.
  if (style === 'full') return null
  // Nothing but a picture, or a line.
  if (core.component === CameraWidget && style === 'image') return null
  if (style === 'chart' && size.h === 1) return null
  // Its parts, without a header.
  if (style === 'chart' && core.component === EnergyWidget && size.w < 4) return null
  return core.icon ?? 'device'
}

const sizeKey = ({ w, h }: GridSize): string => `${w}x${h}`

export interface WidgetSettingsProps extends OptionTabsProps {
  readonly name: string
  readonly size: GridSize
  /** The columns of its section: a wider size does not fit. */
  readonly columns: number
  /** Not on the page yet: it starts at the size of what it shows. */
  readonly isNew?: boolean
  readonly styling?: WidgetStyling
  readonly onDone: (change: WidgetChange) => void
  readonly onClose: () => void
}

interface SizeNoteProps {
  readonly waiting: boolean
  readonly from: GridSize
  readonly to: GridSize
}

/** The size is not a setting: it follows the style, and the rest is done on the page. */
function SizeNote({ from, to, waiting }: SizeNoteProps): ReactNode {
  const { t } = useTranslation()
  const cells = ({ w, h }: GridSize): string => t('dashboards.grid.cells', { w, h })
  if (waiting)
    return <p className="text-sm text-foreground-muted">{t('dashboards.style.reading')}</p>
  return (
    <p className="text-sm text-foreground-muted">
      {sizeKey(from) === sizeKey(to) ? (
        t('dashboards.style.dragCorner')
      ) : (
        <Trans
          i18nKey="dashboards.style.becomes"
          values={{ from: cells(from), to: cells(to) }}
          components={{ strong: <strong className="text-foreground" /> }}
        />
      )}
    </p>
  )
}

/** The widgets of no device whose settings change what they draw: shown while they are set. */
const DRAWN_INVENTED: ReadonlySet<string> = new Set(['attention', 'system'])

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
  const ownName = autoName({ ...widget, config }, { t, language: i18n.language }) ?? props.ownName
  const { title, options, unfinished, tabs } = useOptionTabs({ ...props, ownName })
  const setSetting: WidgetFieldsProps['onChange'] = (key, value) =>
    setConfig((old) => withSetting(old, key, value))

  const read = deviceId === undefined ? undefined : tiles?.tileOf(deviceId)
  const styling = canHaveStyle(widget) ? props.styling : undefined
  const drafted = useStyleDraft({
    callerId: editing.callerId,
    isAdmin,
    widget,
    deviceId,
    tile: read?.status === 'ok' ? read.tile : null,
    size,
    columns,
    scaleOf: styling?.scaleOf ?? NO_SCALE,
  })
  // What it is with the style as chosen so far; its settings are kept whole until "Done".
  const drawn = { ...widget, widgetId: drafted.widgetId }
  const core = coreWidgetOf(drawn)
  const isUnread = read?.status === 'gone' || read?.status === 'failed'
  const cells = styling ? drafted.size : (picked ?? fittingSize(found, columns) ?? size)
  const offered = (core?.sizes ?? []).filter(({ w }) => w <= columns)
  // The one it was dragged to is a size like the others.
  const sizes = offered.some((one) => sizeKey(one) === sizeKey(cells))
    ? offered
    : [cells, ...offered]
  const offer = coreOfferOf(widget.widgetId)

  /** `undefined`: as it is stored. */
  const [second, setSecond] = useState<number | null>()

  const pickDevice = (next: number): void => {
    if (next === deviceId) return
    setDevices([next, ...devices.slice(1)])
    // A reading belongs to its device: the new one may not have it.
    setSetting('series', '')
    styling?.onDevice(next)
  }

  // What nobody touched stays as it is, also when a newer hub wrote it.
  const touched = config !== widget.config
  const stored = auto === 'computed-value' && touched ? storedValueOf(config) : config
  const named = withSetting(stored, 'title', title.trim())
  const change: WidgetContent = {
    config: becoming({ ...widget, config: named }, drafted.widgetId).config,
    devices,
    options: withStyle(options, drafted.style),
  }
  const submit = (): void =>
    onDone({
      ...change,
      size: cells,
      ...(drafted.widgetId !== widget.widgetId && { becomes: drafted.widgetId }),
      ...(drafted.sizes && { sizes: drafted.sizes }),
      ...(second !== undefined && { second: second === null ? null : { device: second } }),
    })

  const icon = core ? iconSettingOf(core, styling ? drafted.value : 'now', cells) : null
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
        <OneDevicePicker
          callerId={editing.callerId}
          deviceId={deviceId}
          {...(offer && { limits: offer })}
          onPick={pickDevice}
        />
      )}
      {styling && isUnread ? (
        <p role="status" className="text-sm text-foreground-muted">
          {t(read?.status === 'gone' ? 'dashboards.tile.unavailable' : 'dashboards.tile.notRead')}
        </p>
      ) : styling ? (
        <StyleField
          choices={drafted.choices}
          value={drafted.value}
          subject={drafted.subject}
          onChange={drafted.choose}
        >
          <SizeNote from={size} to={cells} waiting={drafted.waiting} />
        </StyleField>
      ) : (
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
      )}
      {widget.source === 'core' && drafted.widgetId === 'device-tile' && (
        <SecondField
          deviceId={second === undefined ? (secondDeviceOf(widget) ?? null) : second}
          onChange={setSecond}
        />
      )}
      {auto === 'auto-list' && <AutoListFields {...autoFields} />}
      {auto === 'computed-value' && <ComputedValueFields {...autoFields} />}
      {auto === null && (
        <WidgetFields
          widget={{ ...drawn, config, devices }}
          size={cells}
          {...(styling && { drawnIn: drafted.value })}
          subject={drafted.subject}
          tile={read?.status === 'ok' ? read.tile : null}
          callerId={editing.callerId}
          onChange={setSetting}
        />
      )}
    </>
  )
  const { look, rule } = tabs({
    hideTitle: core?.named !== false,
    title: true,
    icon,
    accent: icon !== null,
    device: isAdmin && count === 'one' && deviceId !== undefined,
  })
  const incomplete =
    (count === 'many' && devices.length === 0) ||
    ((touched || props.isNew === true) && !fits(auto, stored))
  return (
    <SettingsDialog
      name={name}
      onDone={submit}
      onClose={onClose}
      waiting={drafted.waiting}
      unfinished={incomplete ? 'content' : unfinished}
      {...(!styling &&
        DRAWN_INVENTED.has(widget.widgetId) && {
          // What it could say, from an invented house: the person's own is read on the page.
          preview: (
            <DemoContext.Provider value={true}>
              <StylePreview
                widget={{ ...drawn, config: change.config, look: change.options.look }}
                size={cells}
                cellPx={props.styling?.cellPx ?? null}
              />
            </DemoContext.Provider>
          ),
        })}
      {...(styling && {
        preview: (
          <StylePreview
            widget={{
              ...drawn,
              config: change.config,
              devices: [...devices],
              look: change.options.look,
            }}
            size={cells}
            cellPx={styling.cellPx}
          />
        ),
      })}
      tabs={{
        content,
        // A tab whose every field changes nothing that is drawn is not offered.
        ...(core?.plain === true ? { rule } : { look, rule }),
      }}
    />
  )
}
