/** What the weather is drawn of, with a style and without one. */
import { formatReading, type WeatherHour, type WeatherNextPrecipitation } from '@dominevo/types'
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
import type { GridSize } from '../model/layout'
import { PictureOnly, WideLinks } from './TileLink'
import { useSeenNow } from './use-seen-now'
import { skyGlyph, skyWord } from './weather-words'

const HOUR_MS = 3_600_000

export type LiveForecast = Extract<Forecast, { readonly state: 'ready' }>
type NotReady = Exclude<Forecast, LiveForecast>

export const hoursShown = ({ w }: GridSize): number => (w >= 6 ? 8 : w >= 4 ? 5 : 3)

/** "12°" in the scale of the person; a dash for what the source did not say. */
function useDegrees(): (celsius: number | null) => string {
  const preferences = useUnitPreferences()
  return (value) => {
    if (value === null) return '—'
    const preference = preferenceForQuantity(preferences, 'temperature')
    return `${formatReading({ value, quantity: 'temperature', precision: 0, preference }).text}°`
  }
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
    if (next.state !== 'expected') return null
    const { kind, startMs, endMs } = next
    if (startMs > now) return t(`dashboards.weather.${kind}From`, { time: timeOf(startMs) })
    if (endMs === null) return t(`dashboards.weather.${kind}Now`)
    return endMs > now ? t(`dashboards.weather.${kind}Until`, { time: timeOf(endMs) }) : null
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
  // An hour stays until it is over.
  const ahead = (hourly ?? []).filter(({ startMs }) => startMs + HOUR_MS > now)
  const isOver = ahead.length === 0 && hourly !== null && hourly.length > 0
  const isOld = isTooOld(age) || (isOver && age >= HOUR_MS)
  const ageHours = Math.floor(age / HOUR_MS)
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

type Unavailable = Extract<NotReady, { readonly state: 'unavailable' }>
type Reason = Exclude<NotReady, Unavailable>['state'] | Unavailable['reason']

export const NOT_READY: Readonly<Record<Reason, readonly [icon: LucideIcon, line: string]>> = {
  'needs-update': [ArrowUpCircle, 'dashboards.auto.hubNeedsUpdate'],
  'home-not-set': [MapPinOff, 'dashboards.weather.homeNotSet'],
  'place-removed': [MapPinOff, 'dashboards.weather.placeRemoved'],
  // It names no place: it may be one of somebody else.
  'place-not-found': [MapPinOff, 'dashboards.weather.placeNotYours'],
  'home-position-unread': [RefreshCw, 'dashboards.weather.homeUnread'],
  'no-forecast-yet': [CloudSun, 'dashboards.weather.notYet'],
}

export const reasonOf = (answer: NotReady): Reason =>
  answer.state === 'unavailable' ? answer.reason : answer.state
