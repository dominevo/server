/** The energy of the house: its system is read beside its tile, which does not carry it. */
import { EnergySystemStatusSchema } from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { useDeviceStatus } from '../../dashboards/data/use-device-status'
import { textSetting } from '../../dashboards/model/widget-name'
import { energyDrawn } from '../map/energy'
import { EnergyTile } from '../tiles/EnergyTile'
import { useWords } from '../words'
import { NoteView } from './NoteView'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { TileView } from './TileView'

const GONE: TileRead = { status: 'gone' }
const READ_DEADLINE_MS = 20_000

export function EnergyCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onOpen } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const client = useCapClient()
  const [deviceId] = widget.devices
  const read = devices.find((one) => one.deviceId === deviceId)?.read ?? GONE
  const known = deviceId !== undefined && read.status === 'ok' && read.tile.state !== 'offline'
  const status = useDeviceStatus({
    cap: 'energy-system',
    deviceId: deviceId ?? 0,
    read: (input) =>
      client.query('energySystem', 'getStatus', input, { deadlineMs: READ_DEADLINE_MS }),
    schema: EnergySystemStatusSchema,
    enabled: known,
  })
  const old = stale || (status.status === 'ok' && status.stale === true)
  const drawn = energyDrawn(
    { widget, size: { w, h }, text, language, stale: old },
    read,
    known ? status : { status: 'pending' },
    textSetting(widget, 'title'),
  )
  // It commands nothing: a press opens what was set for it, else the sheet of its device; where the
  // read failed it reads again.
  const open = deviceId !== undefined && read.status === 'ok' ? () => onOpen(deviceId) : undefined
  const retry = status.status === 'failed' ? status.retry : undefined
  const handlers = {
    onPress: retry ?? pageTapOf(props) ?? open,
    onLongPress: open,
    openLabel: text('dashboardsApp.sheet.open'),
  }
  if (drawn.kind === 'parts') return <EnergyTile data={drawn.data} {...handlers} />
  // A value that is not known takes no press, but for the one that reads it again.
  if (retry) return <NoteView drawn={drawn.drawn} onPress={retry} />
  return <TileView drawn={drawn.drawn} handlers={handlers} />
}
