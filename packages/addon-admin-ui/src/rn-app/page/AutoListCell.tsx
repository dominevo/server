/** An automatic list: what the hub works out for the page, drawn with the tiles of its devices. */
import { type ReactElement, useRef } from 'react'
import { useAutoWidgets } from '../../dashboards/data/auto-widgets'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { mainAsk } from '../commands/offered'
import { autoListDrawn } from '../map/auto-list'
import { ListTile } from '../tiles/ListTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'

export function AutoListCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onOpen, onCommand, onReload } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const auto = useAutoWidgets()
  // The answer to a question comes long after the press: the row is marked in the list as it is then.
  const latest = useRef(auto)
  latest.current = auto
  const deviceOf = (id: number) => devices.find((one) => one.deviceId === id)
  const tileOf = (id: number): TileRead => deviceOf(id)?.read ?? { status: 'pending' }
  const read = auto.readOf(widget.id)
  const drawn = autoListDrawn(
    { widget, size: { w, h }, text, language, stale: stale || auto.stale },
    { read, rows: auto.rowsOf(widget.id), tileOf, commandOf: (id) => deviceOf(id)?.command },
  )
  const page = pageTapOf(props)
  // A press on a row opens its device, unless something else was chosen for the whole widget.
  const onRow = (key: string): void => {
    if (widget.tap === undefined) {
      if (tileOf(Number(key)).status === 'ok') onOpen(Number(key))
      else onReload()
    } else page?.()
  }
  const onAction = (key: string): void => {
    const deviceId = Number(key)
    const one = tileOf(deviceId)
    if (one.status !== 'ok') return
    const ask = mainAsk(one.tile)
    if (ask === null) return
    // A code is typed in the sheet, never carried by a press.
    if (ask.needsInput === true || one.tile.primary?.needsInput === true) return onOpen(deviceId)
    onCommand(deviceId, ask, (sent) => latest.current.pressed(widget.id, deviceId, sent))
  }
  return (
    <ListTile
      data={drawn.data}
      onRow={widget.tap === undefined || page ? onRow : undefined}
      onAction={onAction}
      onMessage={drawn.retry ? auto.reload : page}
    />
  )
}
