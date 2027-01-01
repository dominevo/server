/** The battery of a device: its level is read beside its tile, which does not carry it. */
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { batteryTile } from '../map/battery'
import { BaseTile } from '../tiles/BaseTile'
import { SliderTile } from '../tiles/SliderTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { TileView } from './TileView'
import { useBatteryValues } from './use-battery-values'

const GONE: TileRead = { status: 'gone' }
const NONE: readonly number[] = []

export function BatteryCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onOpen, onReload } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const [deviceId] = widget.devices
  const read = devices.find((one) => one.deviceId === deviceId)?.read ?? GONE
  const known = deviceId !== undefined && read.status === 'ok'
  const batteries = useBatteryValues(known ? [deviceId] : NONE, true)
  const battery = known ? batteries.of(deviceId) : ({ status: 'pending' } as const)
  const drawn = batteryTile(
    { widget, size: { w, h }, text, language, stale: stale || batteries.stale },
    read,
    battery,
  )
  // It commands nothing: a press opens what was set for it, else the sheet of its device.
  const open = known ? () => onOpen(deviceId) : undefined
  const unread = read.status === 'failed' ? onReload : undefined
  const again = known && battery.status === 'failed' ? batteries.retry : unread
  const press = again ?? pageTapOf(props) ?? open
  const handlers = {
    onPress: press,
    onLongPress: open,
    openLabel: text('dashboardsApp.sheet.open'),
  }
  // Also while nothing is known of the battery: the sheet says what the device itself says.
  if (drawn.kind === 'base') return <BaseTile data={drawn.data} opens {...handlers} />
  if (drawn.kind === 'slider') return <SliderTile data={drawn.data} opens {...handlers} />
  return <TileView drawn={drawn} handlers={handlers} />
}
