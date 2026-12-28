/** The weather of one place: now, when it will rain, and the next hours. */
import { WEATHER_HOME_PLACE_ID } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useForecast } from '../data/use-weather'
import type { GridSize } from '../model/layout'
import { BigValue } from './large/BigValue'
import { MissingTile, NotReadLink, Waiting } from './TileCard'
import { IconTile, TileFrame, TONE_FILL, useIcon } from './TileFrame'
import {
  Credit,
  Hours,
  hoursShown,
  type LiveForecast,
  NOT_READY,
  reasonOf,
  useWeatherNow,
} from './weather-parts'
import { type SizedWidgetProps, textSetting } from './widget-props'

interface ForecastTileProps {
  readonly forecast: LiveForecast
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

function ForecastTile({ forecast, title, look, size }: ForecastTileProps): ReactNode {
  const { t } = useTranslation()
  const { sky, rain, temperature, old, ahead, isOver, hourOf } = useWeatherNow(forecast)
  const chosen = useIcon(look?.icon, 'cloud-sun')
  const line = old ?? [sky, rain].filter((one) => one !== null).join(', ')
  const hours = ahead.slice(0, hoursShown(size))
  return (
    <TileFrame
      look={old !== null ? 'unknown' : 'plain'}
      icon={
        <IconTile
          icon={chosen}
          className={TONE_FILL[old !== null ? 'muted' : (look?.accent ?? 'info')]}
        />
      }
      name={title ?? forecast.place.name ?? t('dashboards.widget.weather')}
      nameHidden={look?.title === 'hidden'}
      line={old !== null ? <span className="text-warning">{line}</span> : line}
      trailing={
        <BigValue className={cn(old !== null && 'text-foreground-muted')}>{temperature}</BigValue>
      }
    >
      <div className="absolute inset-x-3 top-13 bottom-8">
        {hours.length > 0 ? (
          <Hours hours={hours} hourOf={hourOf} />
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
