/** A computed value: what the hub works out for the page, asked with the automatic lists. */
import type { ReactElement } from 'react'
import { useAutoWidgets } from '../../dashboards/data/auto-widgets'
import { useDashboardHost } from '../../dashboards/data/host'
import { computedDrawn } from '../map/computed-value'
import { ValueTile } from '../tiles/ValueTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'

export function ComputedValueCell(props: PageCellProps): ReactElement {
  const { widget, w, h, stale } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const auto = useAutoWidgets()
  const drawn = computedDrawn(
    { widget, size: { w, h }, text, language, stale: stale || auto.stale },
    auto.readOf(widget.id),
  )
  return <ValueTile data={drawn.data} onPress={drawn.retry ? auto.reload : pageTapOf(props)} />
}
