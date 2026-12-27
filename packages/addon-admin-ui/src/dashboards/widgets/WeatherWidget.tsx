/** The weather of one place: now, when it will rain, and the next hours. */
import {
  formatReading,
  WEATHER_HOME_PLACE_ID,
  type WeatherHour,
  type WeatherNextPrecipitation,
} from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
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
import { ageOf, type Forecast, isTooOld, useForecast } from '../data/use-weather'
import type { GridSize } from '../model/layout'
import { BigValue } from './large/BigValue'
import { MissingTile, NotReadLink, PictureOnly, Waiting } from './TileCard'
import { IconTile, TileFrame, TONE_FILL, useIcon } from './TileFrame'
import { useSeenNow } from './use-seen-now'
import { skyGlyph, skyWord } from './weather-words'
import { type SizedWidgetProps, textSetting } from './widget-props'

const HOUR_MS = 3_600_000

type Ready = Extract<Forecast, { readonly state: 'ready' }>
type NotReady = Exclude<Forecast, Ready>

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

const hoursShown = ({ w }: GridSize): number => (w >= 6 ? 8 : w >= 4 ? 5 : 3)

interface HoursProps {
  readonly hours: readonly WeatherHour[]
  readonly hourOf: (ms: number) => string
}

function Hours({ hours, hourOf }: HoursProps): ReactNode {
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

/** Shown wherever the forecast is shown: the source asks for it. */
function Credit({ credit }: { readonly credit: Ready['source']['credit'] }): ReactNode {
  const isPicture = useContext(PictureOnly)
  const className = 'truncate text-caption text-foreground-muted'
  if (isPicture) return <span className={className}>{credit.shortText}</span>
  return (
    <a
      href={credit.url}
      title={credit.text}
      target="_blank"
      rel="noreferrer"
      className={cn(
        className,
        'rounded-sm underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
      )}
    >
      {credit.shortText}
    </a>
  )
}

interface ForecastTileProps {
  readonly forecast: Ready
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

function ForecastTile({ forecast, title, look, size }: ForecastTileProps): ReactNode {
  const { t } = useTranslation()
  const text = useUiText()
  const now = useSeenNow()
  const degrees = useDegrees()
  const clock = useClockAt(forecast.place.timeZone)
  const precipitation = usePrecipitationText(clock.time)
  const chosen = useIcon(look?.icon, 'cloud-sun')
  const { current, hourly } = forecast.forecast
  const age = ageOf(forecast, now)
  // An hour stays until it is over.
  const ahead = (hourly ?? []).filter(({ startMs }) => startMs + HOUR_MS > now)
  const isOver = ahead.length === 0 && hourly !== null && hourly.length > 0
  const old = isTooOld(age) || (isOver && age >= HOUR_MS)
  const sky = current && skyWord(current, text)
  const line = old
    ? t('dashboards.weather.old', { count: Math.floor(age / HOUR_MS) })
    : [sky, precipitation(forecast.nextPrecipitation, now)].filter((one) => one).join(', ')
  const hours = ahead.slice(0, hoursShown(size))
  return (
    <TileFrame
      look={old ? 'unknown' : 'plain'}
      icon={
        <IconTile icon={chosen} className={TONE_FILL[old ? 'muted' : (look?.accent ?? 'info')]} />
      }
      name={title ?? forecast.place.name ?? t('dashboards.widget.weather')}
      nameHidden={look?.title === 'hidden'}
      line={old ? <span className="text-warning">{line}</span> : line}
      trailing={
        <BigValue className={cn(old && 'text-foreground-muted')}>
          {degrees(current?.temperature ?? null)}
        </BigValue>
      }
    >
      <div className="absolute inset-x-3 top-13 bottom-8">
        {hours.length > 0 ? (
          <Hours hours={hours} hourOf={clock.hour} />
        ) : (
          <p className="text-xs text-foreground-muted">
            {t(isOver ? 'dashboards.weather.hoursOver' : 'dashboards.weather.noHours')}
          </p>
        )}
      </div>
      <div className="absolute inset-x-3 bottom-2.5 flex justify-end leading-4">
        <Credit credit={forecast.source.credit} />
      </div>
    </TileFrame>
  )
}

type Unavailable = Extract<NotReady, { readonly state: 'unavailable' }>
type Reason = Exclude<NotReady, Unavailable>['state'] | Unavailable['reason']

const NOT_READY: Readonly<Record<Reason, readonly [icon: LucideIcon, line: string]>> = {
  'needs-update': [ArrowUpCircle, 'dashboards.auto.hubNeedsUpdate'],
  'home-not-set': [MapPinOff, 'dashboards.weather.homeNotSet'],
  'place-removed': [MapPinOff, 'dashboards.weather.placeRemoved'],
  // It names no place: it may be one of somebody else.
  'place-not-found': [MapPinOff, 'dashboards.weather.placeNotYours'],
  'home-position-unread': [RefreshCw, 'dashboards.weather.homeUnread'],
  'no-forecast-yet': [CloudSun, 'dashboards.weather.notYet'],
}

const reasonOf = (answer: NotReady): Reason =>
  answer.state === 'unavailable' ? answer.reason : answer.state

export function WeatherWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  const read = useForecast(textSetting(widget, 'placeId') ?? WEATHER_HOME_PLACE_ID)
  const name = title ?? t('dashboards.widget.weather')
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'denied') {
    return <MissingTile name={name} line={t('dashboards.weather.denied')} />
  }
  if (read.status === 'failed') {
    return <MissingTile icon={RefreshCw} name={name} line={<NotReadLink onPress={read.retry} />} />
  }
  if (read.data.state === 'ready') {
    return <ForecastTile forecast={read.data} title={title} look={widget.look} size={size} />
  }
  const [icon, line] = NOT_READY[reasonOf(read.data)]
  return <MissingTile icon={icon} name={name} line={t(line)} />
}
