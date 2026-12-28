/** The weather of a place with a style: the sky now, or the next hours. Who it is by is always there. */
import { WEATHER_HOME_PLACE_ID } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useForecast } from '../../data/use-weather'
import type { GridSize } from '../../model/layout'
import { BigValue } from '../large/BigValue'
import { Waiting } from '../TileCard'
import { IconTile, type IconTileProps, TONE_FILL, useIcon } from '../TileFrame'
import {
  Credit,
  Hours,
  hoursShown,
  type LiveForecast,
  NOT_READY,
  reasonOf,
  useWeatherNow,
} from '../weather-parts'
import { textSetting } from '../widget-props'
import { MissingForm } from './MissingForm'
import { Header } from './parts'
import { SimpleView } from './SimpleTile'

const WIDE = 4

export interface WeatherFormProps {
  readonly widget: DashboardWidget
  readonly size: GridSize
  readonly drawnIn: 'simple' | 'chart'
}

interface ForecastFormProps extends WeatherFormProps {
  readonly forecast: LiveForecast
}

const said = (...words: readonly (string | null)[]): string =>
  words.filter((one) => one !== null && one !== '—').join(', ')

/** "7 h ago": in one cell there is no room for more. */
const shortAge = (hours: number, language: string): string =>
  new Intl.RelativeTimeFormat(language, { style: 'narrow' }).format(-hours, 'hour')

function ForecastForm({ forecast, widget, size, drawnIn }: ForecastFormProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { look } = widget
  const { sky, rain, temperature, old, ageHours, ahead, isOver, hourOf } = useWeatherNow(forecast)
  const icon = useIcon(look?.icon, 'cloud-sun')
  const tone = TONE_FILL[old !== null ? 'muted' : (look?.accent ?? 'info')]
  const iconAt = (iconSize: IconTileProps['size']): ReactNode => (
    <IconTile icon={icon} className={tone} size={iconSize} />
  )
  const name =
    textSetting(widget, 'title') ??
    forecast.place.name ??
    t(forecast.place.kind === 'home' ? 'dashboards.weather.home' : 'dashboards.widget.weather')
  const nameHidden = look?.title === 'hidden'
  const now = said(sky, temperature)
  const credit = <Credit credit={forecast.source.credit} inCell={size.w === 1} />
  if (drawnIn === 'simple' || size.w === 1) {
    const nothing = t('dashboards.tile.unknown')
    const line = old ?? (now === '' ? nothing : now)
    const rest = old ?? said(sky, rain)
    const cell = old === null ? temperature : shortAge(ageHours, i18n.language)
    return (
      <SimpleView
        state={old === null ? 'plain' : 'unknown'}
        texts={
          size.w === 1
            ? { short: line, line, rest, cell }
            : { short: temperature, line, rest: rest === '' ? nothing : rest }
        }
        icon={iconAt}
        name={name}
        nameHidden={nameHidden}
        size={size}
        oneCell="value"
        wrap
        credit={credit}
      />
    )
  }
  const wide = size.w >= WIDE
  const hours = ahead.slice(0, hoursShown(size))
  return (
    <div
      data-look={old === null ? 'plain' : 'unknown'}
      className="flex h-full flex-col bg-surface p-3 pb-2.5"
    >
      <Header
        wrap
        control={{
          icon: iconAt('small'),
          name,
          nameHidden,
          line: old ?? (wide ? said(sky, rain) : now),
          problem: null,
        }}
        trailing={
          wide && (
            <BigValue className={cn(old !== null && 'text-foreground-muted')}>
              {temperature}
            </BigValue>
          )
        }
      />
      <div className="min-h-0 flex-1 py-1">
        {hours.length > 0 ? (
          <Hours hours={hours} hourOf={hourOf} />
        ) : (
          <p className="pt-2 text-xs text-foreground-muted">
            {t(isOver ? 'dashboards.weather.hoursOver' : 'dashboards.weather.noHours')}
          </p>
        )}
      </div>
      <div className="flex min-w-0 justify-end leading-4">{credit}</div>
    </div>
  )
}

/** The place is chosen in the settings: the short words for it are for the narrow sizes. */
const SHORTER: Readonly<Partial<Record<ReturnType<typeof reasonOf>, string>>> = {
  'place-removed': 'dashboards.weather.placeRemovedShort',
}

export function WeatherForm(props: WeatherFormProps): ReactNode {
  const { widget, size } = props
  const { t } = useTranslation()
  const name = textSetting(widget, 'title') ?? t('dashboards.widget.weather')
  const read = useForecast(textSetting(widget, 'placeId') ?? WEATHER_HOME_PLACE_ID)
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'failed') {
    return (
      <MissingForm
        icon={RefreshCw}
        name={name}
        size={size}
        words={t('dashboards.tile.notRead')}
        onRetry={read.retry}
      />
    )
  }
  if (read.status === 'ok' && read.data.state === 'ready')
    return <ForecastForm {...props} forecast={read.data} />
  const reason = read.status === 'ok' && read.data.state !== 'ready' ? reasonOf(read.data) : null
  const [icon, line] =
    reason === null ? [undefined, 'dashboards.weather.denied'] : NOT_READY[reason]
  const words = t((size.w < WIDE && reason !== null && SHORTER[reason]) || line)
  return (
    <MissingForm
      {...(icon && { icon })}
      name={size.w === 1 ? `${name}, ${words}` : name}
      size={size}
      words={size.w === 1 ? t('dashboards.tile.unavailable') : words}
    />
  )
}
