/** The time: only this tile is drawn again when the minute changes. */
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import { useDateLocale } from '../kit-parts'
import { clockDrawn } from '../map/clock'
import { ValueTile } from '../tiles/ValueTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { useSeenMinute } from './use-seen-minute'

export function ClockCell(props: PageCellProps): ReactElement {
  const { widget, w, h } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const locale = useDateLocale()
  const now = useSeenMinute()
  // The clock is the phone's own: a hub that is away does not make it old.
  const context = { widget, size: { w, h }, text, language, stale: false }
  return <ValueTile data={clockDrawn(context, locale, now)} onPress={pageTapOf(props)} />
}
