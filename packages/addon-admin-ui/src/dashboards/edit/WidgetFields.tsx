/** What each core widget asks for beside its device and its size. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { FormField, ScopeList, Select, Textarea, TIMEZONES } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCalendars } from '../data/use-calendars'
import {
  ATTENTION_SHOWS,
  attentionShowOf,
  BATTERY_CHOICES,
  batteryPercentOf,
  showsBatteries,
} from '../model/attention'
import type { GridSize } from '../model/layout'
import type { StyleSubject } from '../model/style-sizes'
import { SYSTEM_VIEWS, systemViewOf } from '../model/system'
import { listSetting, textSetting } from '../widgets/widget-props'
import { HomePlaceField } from './PeopleFields'
import { PlaceField } from './PlaceField'
import { RoomField } from './RoomField'
import { SeriesField } from './SeriesField'
import type { StyleChoice } from './StyleField'
import type { withSetting } from './widget-options'

export interface WidgetFieldsProps {
  /** With the settings and the device as chosen so far. */
  readonly widget: DashboardWidget
  /** As chosen so far, in cells. */
  readonly size: GridSize
  /** Absent for a widget that cannot have a style. */
  readonly drawnIn?: StyleChoice
  /** What it is of, and the tile of its device; `null` while they are not known. */
  readonly subject?: StyleSubject | null
  readonly tile?: DeviceTile | null
  /** Who is asking: what is read belongs to them. */
  readonly callerId: string
  readonly onChange: (key: string, value: Parameters<typeof withSetting>[2]) => void
}

/** In one cell there is room for one line. */
function LineField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.line')
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={textSetting(widget, 'line') === 'name' ? 'name' : 'value'}
        onChange={({ target }) => onChange('line', target.value === 'name' ? 'name' : '')}
        options={[
          { value: 'value', label: t('dashboards.edit.settings.lineValue') },
          { value: 'name', label: t('dashboards.edit.settings.lineName') },
        ]}
      />
    </FormField>
  )
}

function FitField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.fit')
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={textSetting(widget, 'fit') ?? 'cover'}
        onChange={({ target }) => onChange('fit', target.value === 'cover' ? '' : target.value)}
        options={[
          { value: 'cover', label: t('dashboards.edit.settings.cover') },
          { value: 'contain', label: t('dashboards.edit.settings.contain') },
        ]}
      />
    </FormField>
  )
}

function ZoneField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.timeZone')
  const value = textSetting(widget, 'timeZone') ?? ''
  const unknown = value !== '' && !TIMEZONES.some(({ id }) => id === value)
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange('timeZone', event.target.value)}
        options={[
          { value: '', label: t('dashboards.edit.settings.zoneOfScreen') },
          ...TIMEZONES.map((zone) => ({ value: zone.id, label: zone.label })),
          ...(unknown ? [{ value, label: value }] : []),
        ]}
      />
    </FormField>
  )
}

function TextField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.text')
  const { text } = widget.config
  return (
    <FormField label={label}>
      <Textarea
        aria-label={label}
        rows={5}
        maxLength={NOTE_LENGTH}
        value={typeof text === 'string' ? text : ''}
        onChange={(event) => onChange('text', event.target.value)}
      />
    </FormField>
  )
}

function CalendarsField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const calendars = useCalendars()
  const known = calendars.status === 'ok' ? calendars.data : []
  return (
    <FormField
      label={t('dashboards.edit.settings.calendars')}
      description={t('dashboards.edit.settings.noCalendarChosen')}
    >
      <ScopeList
        items={known.map(({ id, name }) => ({ id, name }))}
        listState={
          calendars.status === 'ok'
            ? 'answered'
            : calendars.status === 'pending'
              ? 'pending'
              : 'failed'
        }
        noun="calendar"
        searchOnly
        searchPlaceholder={t('dashboards.edit.settings.findCalendar')}
        emptyMeansAll
        value={listSetting(widget, 'calendarIds')}
        onChange={(ids) => onChange('calendarIds', ids)}
      />
    </FormField>
  )
}

/** What needs a hand: which family, and under what a battery is low. A default is not stored. */
function AttentionFields({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const show = attentionShowOf(widget.config['show'])
  const percent = batteryPercentOf(widget.config['batteryPercent'])
  // A threshold set elsewhere that is none of the offered ones is shown, and kept.
  const percents = [...new Set([...BATTERY_CHOICES, ...(percent === undefined ? [] : [percent])])]
  const showLabel = t('dashboards.edit.settings.show')
  const percentLabel = t('dashboards.edit.settings.batteryPercent')
  return (
    <>
      <FormField label={showLabel}>
        <Select
          aria-label={showLabel}
          value={show}
          onChange={({ target }) => onChange('show', target.value === 'all' ? '' : target.value)}
          options={ATTENTION_SHOWS.map((value) => ({
            value,
            label: t(`dashboards.attention.${value}`),
          }))}
        />
      </FormField>
      {showsBatteries(show) && (
        <FormField label={percentLabel}>
          <Select
            aria-label={percentLabel}
            value={percent === undefined ? '' : String(percent)}
            onChange={({ target }) =>
              onChange('batteryPercent', target.value === '' ? '' : Number(target.value))
            }
            options={[
              { value: '', label: t('dashboards.edit.settings.asNotifications') },
              ...percents
                .sort((a, b) => a - b)
                .map((one) => ({ value: String(one), label: `${one}%` })),
            ]}
          />
        </FormField>
      )}
    </>
  )
}

/** The tile of the administrators: which of its views. */
function SystemViewField({ widget, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const label = t('dashboards.edit.settings.show')
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={systemViewOf(widget.config['view'])}
        onChange={({ target }) => onChange('view', target.value === 'system' ? '' : target.value)}
        options={SYSTEM_VIEWS.map((value) => ({ value, label: t(`dashboards.system.${value}`) }))}
      />
    </FormField>
  )
}

/** Characters: the whole document has a bound in bytes. */
const NOTE_LENGTH = 4000

export function WidgetFields(props: WidgetFieldsProps): ReactNode {
  const { widget, size, drawnIn, subject } = props
  switch (widget.widgetId) {
    case 'device-tile':
      if (drawnIn === 'chart') return subject === 'battery' ? null : <SeriesField {...props} />
      // A cell that is a button says what it does.
      return size.w === 1 && drawnIn !== 'control' ? <LineField {...props} /> : null
    case 'camera':
      return drawnIn === 'simple' ? null : <FitField {...props} />
    case 'sensor-chart':
      // The simple one says what the tile says.
      return widget.devices.length > 0 && drawnIn !== 'simple' ? <SeriesField {...props} /> : null
    case 'agenda':
      return <CalendarsField {...props} />
    case 'weather':
      return <PlaceField {...props} />
    case 'room':
    case 'room-lights':
      return <RoomField {...props} />
    case 'people':
      return <HomePlaceField {...props} />
    case 'clock':
      return <ZoneField {...props} />
    case 'note':
      return <TextField {...props} />
    case 'attention':
      return <AttentionFields {...props} />
    case 'system':
      return <SystemViewField {...props} />
    default:
      return null
  }
}
