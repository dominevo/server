/** The time as a reading: the hour large, the day under it. */
import { formatsIn } from '../../dashboards/model/clock'
import { textSetting } from '../../dashboards/model/widget-name'
import type { ValueTileData } from '../tiles/ValueTile'
import { drawingSize, type MapContext } from './context'

const capital = (words: string): string => words.charAt(0).toLocaleUpperCase() + words.slice(1)

/** `locale` is the phone's: its language and its region. */
export function clockDrawn(
  { widget, size, text }: MapContext,
  locale: string,
  now: number,
): ValueTileData {
  const formatOf = formatsIn(locale, textSetting(widget, 'timeZone'))
  const day = formatOf({ weekday: 'long', day: 'numeric', month: 'long' }).format(now)
  return {
    status: 'ok',
    size: drawingSize(size, 1),
    title: textSetting(widget, 'title') ?? text('dashboardsApp.clock.title'),
    value: formatOf({ hour: '2-digit', minute: '2-digit' }).format(now),
    line: capital(day),
  }
}
