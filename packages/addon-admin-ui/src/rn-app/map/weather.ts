/** The weather of one place: now, when it will rain, and the next hours. */
import { preferenceForQuantity, type UnitPreferences } from '@dominevo/ui-library/headless'
import {
  ageOf,
  type Forecast,
  isTooOld,
  type ReadyForecast,
} from '../../dashboards/data/use-weather'
import type { WidgetRead } from '../../dashboards/data/widget-read'
import { formatsIn } from '../../dashboards/model/clock'
import {
  type CardWord,
  cardWordOf,
  degreesOf,
  hoursAhead,
  hoursShown,
  precipitationOf,
  reasonOf,
  type SkyPoint,
} from '../../dashboards/model/weather'
import { textSetting } from '../../dashboards/model/widget-name'
import type { WeatherHourItem, WeatherTileData } from '../tiles/WeatherTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { quietTile } from './plain'
import { stateOf } from './state'

export interface WeatherReads {
  readonly forecast: WidgetRead<Forecast>
  /** `null` while the person's unit is not known. */
  readonly units: UnitPreferences | null
  /** The phone's: its language and its region. */
  readonly locale: string
  readonly now: number
}

export type WeatherDrawn =
  | { readonly kind: 'card'; readonly data: WeatherTileData; readonly retry?: () => void }
  | { readonly kind: 'line'; readonly drawn: Drawn; readonly retry?: () => void }

/** The pictures of the shared catalogue the web widget draws for the same words. */
const SKY_ICONS: Readonly<Record<CardWord, string>> = {
  sunny: 'sun',
  'clear-night': 'moon',
  partlycloudy: 'cloud-sun',
  cloudy: 'cloud',
  fog: 'cloud-fog',
  rainy: 'cloud-rain',
  pouring: 'cloud-rain',
  snowy: 'cloud-snow',
  'snowy-rainy': 'cloud-snow',
  hail: 'cloud-snow',
  lightning: 'cloud-lightning',
  windy: 'wind',
}
const NO_SKY_ICON = 'cloud-sun'

export const skyIconOf = (word: CardWord | null): string =>
  word === null ? NO_SKY_ICON : SKY_ICONS[word]

const NOT_READY = {
  'needs-update': 'dashboardsApp.tile.needsHub',
  'home-not-set': 'dashboardsApp.weather.homeNotSet',
  'place-removed': 'dashboardsApp.weather.placeRemoved',
  // It names no place: it may be one of somebody else.
  'place-not-found': 'dashboardsApp.weather.placeNotYours',
  'home-position-unread': 'dashboardsApp.weather.homeUnread',
  'no-forecast-yet': 'dashboardsApp.weather.notYet',
} as const

/** Why there is no forecast to draw. */
function noteOf({ text }: MapContext, forecast: Exclude<WidgetRead<Forecast>, Ready>): string {
  if (forecast.status === 'pending') return text('dashboardsApp.tile.loading')
  if (forecast.status === 'denied') return text('dashboardsApp.weather.denied')
  if (forecast.status === 'failed') return text('dashboardsApp.events.retry')
  const { data } = forecast
  return data.state === 'ready' ? '' : text(NOT_READY[reasonOf(data)])
}

type Ready = Extract<WidgetRead<Forecast>, { status: 'ok' }> & {
  readonly data: ReadyForecast & { readonly readAtMs: number }
}

const isReady = (read: WidgetRead<Forecast>): read is Ready =>
  read.status === 'ok' && read.data.state === 'ready'

interface Told {
  readonly sky: string | null
  readonly rain: string | null
  readonly temperature: string
  readonly old: string | null
  readonly icon: string
  readonly hours: readonly WeatherHourItem[]
  readonly noHours: string
}

/** Degrees as the person reads them; before that is known, the hub's, with their own letter. */
const degreesIn =
  (units: UnitPreferences | null) =>
  (celsius: number | null): string => {
    if (units) return degreesOf(celsius, preferenceForQuantity(units, 'temperature'))
    const hubs = degreesOf(celsius, 'metric')
    return celsius === null ? hubs : `${hubs}C`
  }

/** The words of a forecast at this moment, on the clock of its place. */
function toldOf(context: MapContext, { data }: Ready, reads: WeatherReads): Told {
  const { text, widget, size } = context
  const { now, locale, units } = reads
  const { current, hourly } = data.forecast
  const formatOf = formatsIn(locale, data.place.timeZone ?? undefined)
  const hourFormat = formatOf({ hour: 'numeric' })
  const timeFormat = formatOf({ hour: 'numeric', minute: '2-digit' })
  const degrees = degreesIn(units)
  const skyOf = (point: SkyPoint): string | null => {
    const word = cardWordOf(point)
    return word === null ? null : text(`dashboardsApp.weather.sky.${word}`)
  }
  const age = ageOf(data, now)
  const { ahead, isOver, isOld, ageHours } = hoursAhead(hourly, now, age, isTooOld(age))
  const next = precipitationOf(data.nextPrecipitation, now)
  const rain =
    next &&
    text(
      `dashboardsApp.weather.${next.word}`,
      next.atMs === undefined ? {} : { time: timeFormat.format(next.atMs) },
    )
  const word = current && cardWordOf(current)
  return {
    sky: current && skyOf(current),
    rain,
    temperature: degrees(current?.temperature ?? null),
    old: isOld ? text('dashboardsApp.weather.old', { count: ageHours }) : null,
    icon: widget.look?.icon ?? skyIconOf(word),
    hours: ahead.slice(0, hoursShown(size)).map((one) => {
      const hour = hourFormat.format(one.startMs)
      const temperature = degrees(one.temperature)
      const sky = skyOf(one) ?? text('dashboardsApp.tile.unknown')
      return { key: one.startMs, hour, temperature, label: `${hour}, ${sky}, ${temperature}` }
    }),
    noHours: text(isOver ? 'dashboardsApp.weather.hoursOver' : 'dashboardsApp.weather.noHours'),
  }
}

export function weatherDrawn(context: MapContext, reads: WeatherReads): WeatherDrawn {
  const { widget, size, text } = context
  const { forecast } = reads
  const title = textSetting(widget, 'title')
  const told = isReady(forecast) ? toldOf(context, forecast, reads) : null
  const place = isReady(forecast) ? forecast.data.place.name : undefined
  const name = title ?? place ?? text('dashboardsApp.widget.weather')
  const note = isReady(forecast) ? undefined : noteOf(context, forecast)
  const old = context.stale || (forecast.status === 'ok' && forecast.stale === true)
  const aged = { ...context, stale: old && forecast.status !== 'pending' }
  const again = forecast.status === 'failed' ? { retry: forecast.retry } : {}
  if (size.w < 2 || size.h < 2) {
    const line =
      note ?? told?.old ?? [told?.temperature, told?.sky].filter((one) => !!one).join(', ')
    const icon = told?.icon ?? NO_SKY_ICON
    return { kind: 'line', drawn: quietTile(aged, { name, line, icon }), ...again }
  }
  const accent = widget.look?.accent ?? 'info'
  return {
    kind: 'card',
    data: {
      ...stateOf(aged, 'ok'),
      size: drawingSize(size, size.h),
      name,
      nameHidden: widget.look?.title === 'hidden',
      tone: told?.old ? 'neutral' : accent === 'primary' ? 'accentDim' : accent,
      ...(note !== undefined && { note }),
      ...(told && {
        now: {
          head: told.old ?? told.rain,
          warns: told.old !== null,
          temperature: told.temperature,
          sky: told.sky,
          icon: told.icon,
          hours: told.hours,
          noHours: told.noHours,
        },
      }),
    },
    ...again,
  }
}
