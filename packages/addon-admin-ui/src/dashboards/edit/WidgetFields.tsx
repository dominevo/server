/** What each core widget asks for beside its device and its size. */
import type { DashboardWidget } from '@dominevo/types/client'
import { FormField, ScopeList, Select, Textarea, TIMEZONES } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCalendars } from '../data/use-calendars'
import { useSeriesList } from '../data/use-series'
import type { GridSize } from '../model/layout'
import { listSetting, textSetting } from '../widgets/widget-props'
import { HomePlaceField } from './PeopleFields'
import { PlaceField } from './PlaceField'
import { RoomField } from './RoomField'
import type { StyleChoice } from './StyleField'
import type { withSetting } from './widget-options'

export interface WidgetFieldsProps {
  /** With the settings and the device as chosen so far. */
  readonly widget: DashboardWidget
  /** As chosen so far, in cells. */
  readonly size: GridSize
  /** Absent for a widget that cannot have a style. */
  readonly drawnIn?: StyleChoice
  /** Who is asking: what is read belongs to them. */
  readonly callerId: string
  readonly onChange: (key: string, value: Parameters<typeof withSetting>[2]) => void
}

/** The readings of the device the hub keeps a history of. */
function SeriesField({ widget, callerId, onChange }: WidgetFieldsProps): ReactNode {
  const { t } = useTranslation()
  const list = useSeriesList(callerId, widget.devices[0])
  const value = textSetting(widget, 'series') ?? ''
  const kept = (list.data ?? []).filter(({ scope }) => scope === '')
  // A stored reading stays in the list while it is read, and if the hub keeps it no more.
  const unknown = value !== '' && !kept.some(({ key }) => key === value)
  const label = t('dashboards.edit.settings.series')
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange('series', event.target.value)}
        options={[
          { value: '', label: t('dashboards.edit.settings.mainSeries') },
          ...kept.map(({ key, displayName }) => ({ value: key, label: displayName })),
          ...(unknown ? [{ value, label: value }] : []),
        ]}
      />
    </FormField>
  )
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

/** Characters: the whole document has a bound in bytes. */
const NOTE_LENGTH = 4000

export function WidgetFields(props: WidgetFieldsProps): ReactNode {
  const { widget, size, drawnIn } = props
  switch (widget.widgetId) {
    case 'device-tile':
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
    default:
      return null
  }
}
