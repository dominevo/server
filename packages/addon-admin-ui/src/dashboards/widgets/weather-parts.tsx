/** What the weather is drawn of, with a style and without one. */
import type { WeatherHour, WeatherNextPrecipitation } from '@dominevo/types'
import {
  CardIcon,
  cn,
  preferenceForQuantity,
  useUiText,
  useUnitPreferences,
} from '@dominevo/ui-library'
import { ArrowUpCircle, CloudSun, type LucideIcon, MapPinOff, RefreshCw } from 'lucide-react'
import { type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { ageOf, type Forecast, isTooOld } from '../data/use-weather'
import { degreesOf, hoursAhead, type NotReadyReason, precipitationOf } from '../model/weather'
import { PictureOnly, WideLinks } from './TileLink'
import { useSeenNow } from './use-seen-now'
import { skyGlyph, skyWord } from './weather-words'

export { hoursShown, reasonOf } from '../model/weather'

export type LiveForecast = Extract<Forecast, { readonly state: 'ready' }>

/** "12°" in the scale of the person; a dash for what the source did not say. */
function useDegrees(): (celsius: number | null) => string {
  const preferences = useUnitPreferences()
  const preference = preferenceForQuantity(preferences, 'temperature')
  return (value) => degreesOf(value, preference)
}

/** A moment as the clock at the place shows it. */
function useClockAt(timeZone: string | null) {
  const { language } = useTranslation().i18n
  const zone = timeZone === null ? {} : { timeZone }
  const hour = new Intl.DateTimeFormat(language, { hour: 'numeric', ...zone })
  const time = new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', ...zone })
  return { hour: (ms: number) => hour.format(ms), time: (ms: number) => time.format(ms) }
}

/** "rain from 18:00"; null when none is expected, or the source does not say. */
function usePrecipitationText(
  timeOf: (ms: number) => string,
): (next: WeatherNextPrecipitation, now: number) => string | null {
  const { t } = useTranslation()
  return (next, now) => {
    const words = precipitationOf(next, now)
    if (words === null) return null
    const { word, atMs } = words
    return t(`dashboards.weather.${word}`, atMs === undefined ? {} : { time: timeOf(atMs) })
  }
}

export interface WeatherNow {
  /** "Cloudy"; null when the source did not say. */
  readonly sky: string | null
  /** "rain from 18:00"; null when none is expected. */
  readonly rain: string | null
  readonly temperature: string
  /** How old it is, for one nobody should take for the weather of now. */
  readonly old: string | null
  readonly ageHours: number
  /** The hours that are not over. */
  readonly ahead: readonly WeatherHour[]
  readonly isOver: boolean
  readonly hourOf: (ms: number) => string
}

export function useWeatherNow(forecast: LiveForecast): WeatherNow {
  const { t } = useTranslation()
  const text = useUiText()
  const now = useSeenNow()
  const degrees = useDegrees()
  const clock = useClockAt(forecast.place.timeZone)
  const precipitation = usePrecipitationText(clock.time)
  const { current, hourly } = forecast.forecast
  const age = ageOf(forecast, now)
  const { ahead, isOver, isOld, ageHours } = hoursAhead(hourly, now, age, isTooOld(age))
  return {
    sky: current && skyWord(current, text),
    rain: precipitation(forecast.nextPrecipitation, now),
    temperature: degrees(current?.temperature ?? null),
    old: isOld ? t('dashboards.weather.old', { count: ageHours }) : null,
    ageHours,
    ahead,
    isOver,
    hourOf: clock.hour,
  }
}

interface HoursProps {
  readonly hours: readonly WeatherHour[]
  readonly hourOf: (ms: number) => string
}

export function Hours({ hours, hourOf }: HoursProps): ReactNode {
  const text = useUiText()
  const degrees = useDegrees()
  const { t } = useTranslation()
  return (
    <ul className="flex h-full items-center">
      {hours.map((one) => {
        const glyph = skyGlyph(one)
        return (
          <li key={one.startMs} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <span className="truncate text-xs tabular-nums text-foreground-muted">
              {hourOf(one.startMs)}
            </span>
            {glyph === null ? (
              <span className="grid size-6 place-items-center text-foreground-subtle">—</span>
            ) : (
              <CardIcon glyph={glyph} className="size-6 text-foreground" />
            )}
            <span className="sr-only">{skyWord(one, text) ?? t('dashboards.tile.unknown')}</span>
            <span className="text-sm font-semibold tabular-nums text-foreground">
              {degrees(one.temperature)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export interface CreditProps {
  readonly credit: LiveForecast['source']['credit']
  /** In one cell a name of two words takes two rows. */
  readonly inCell?: boolean
}

/** Shown wherever the forecast is shown: the source asks for it. */
export function Credit({ credit, inCell = false }: CreditProps): ReactNode {
  const isPicture = useContext(PictureOnly)
  const wide = useContext(WideLinks)
  const className = cn(
    'text-caption text-foreground-muted',
    inCell ? 'line-clamp-2 text-center leading-3' : 'truncate',
  )
  if (isPicture) return <span className={className}>{credit.shortText}</span>
  const link =
    'rounded-sm underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
  return (
    <a
      href={credit.url}
      title={credit.text}
      target="_blank"
      rel="noreferrer"
      className={
        wide
          ? // A finger needs more than the words: it reaches over them, to the edge of the cell under them.
            cn(
              'relative inline-flex min-w-11 max-w-full justify-center',
              "after:absolute after:-inset-x-1 after:-top-6 after:-bottom-2.5 after:content-['']",
              link,
            )
          : cn(className, link)
      }
    >
      {wide ? <span className={className}>{credit.shortText}</span> : credit.shortText}
    </a>
  )
}

export const NOT_READY: Readonly<
  Record<NotReadyReason, readonly [icon: LucideIcon, line: string]>
> = {
  'needs-update': [ArrowUpCircle, 'dashboards.auto.hubNeedsUpdate'],
  'home-not-set': [MapPinOff, 'dashboards.weather.homeNotSet'],
  'place-removed': [MapPinOff, 'dashboards.weather.placeRemoved'],
  // It names no place: it may be one of somebody else.
  'place-not-found': [MapPinOff, 'dashboards.weather.placeNotYours'],
  'home-position-unread': [RefreshCw, 'dashboards.weather.homeUnread'],
  'no-forecast-yet': [CloudSun, 'dashboards.weather.notYet'],
}
