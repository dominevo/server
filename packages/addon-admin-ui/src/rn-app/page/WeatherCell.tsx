/** The weather of the place the widget was set to, or of the home. */
import { WEATHER_HOME_PLACE_ID } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import { useForecast } from '../../dashboards/data/use-weather'
import { textSetting } from '../../dashboards/model/widget-name'
import { useDateLocale } from '../kit-parts'
import { weatherDrawn } from '../map/weather'
import { WeatherTile } from '../tiles/WeatherTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { TileView } from './TileView'
import { useSeenMinute } from './use-seen-minute'
import { useUnits } from './use-units'

export function WeatherCell(props: PageCellProps): ReactElement {
  const { widget, w, h, stale } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const locale = useDateLocale()
  const now = useSeenMinute()
  const units = useUnits()
  const forecast = useForecast(textSetting(widget, 'placeId') ?? WEATHER_HOME_PLACE_ID)
  const drawn = weatherDrawn(
    { widget, size: { w, h }, text, language, stale },
    { forecast, units, locale, now },
  )
  const press = drawn.retry ?? pageTapOf(props)
  if (drawn.kind === 'card') return <WeatherTile data={drawn.data} onPress={press} />
  return <TileView drawn={drawn.drawn} handlers={{ onPress: press }} />
}
