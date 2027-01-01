/** The card of one device: its detail is the one its sheet reads. */
import type { DeviceTile } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import { useDashboardHost, useHubConnected } from '../../dashboards/data/host'
import { drawnDevice } from '../../dashboards/model/containers'
import { mainAsk } from '../commands/offered'
import { KitCameraPicture } from '../kit-parts'
import type { MapContext } from '../map/context'
import { deviceCardDrawn, noCardDrawn, STATE_ROW } from '../map/device-card'
import { useDetail } from '../sheet/use-detail'
import { ListTile } from '../tiles/ListTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'

interface KnownProps extends PageCellProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly context: MapContext
}

function Known(props: KnownProps): ReactElement {
  const { deviceId, tile, context, devices, widget, onOpen, onCommand } = props
  const { radius } = useKitTheme()
  const connected = useHubConnected()
  const read = useDetail(deviceId, tile, connected)
  // The widget is handed no command of its own: what became of one is told with its device.
  const command = devices.find((one) => one.deviceId === deviceId)?.command
  const drawn = deviceCardDrawn(context, { tile, read, command })
  const page = pageTapOf(props)
  // A press opens the device, unless something else was chosen for the whole widget.
  const press = widget.tap === undefined ? () => onOpen(deviceId) : page
  const onAction = (key: string): void => {
    const ask = key === STATE_ROW ? mainAsk(tile) : null
    if (ask === null) return
    // A code is typed in the sheet, never carried by a press.
    if (ask.needsInput === true || tile.primary?.needsInput === true) return onOpen(deviceId)
    onCommand(deviceId, ask)
  }
  return (
    <ListTile
      data={drawn.data}
      onRow={press}
      onAction={onAction}
      onMessage={drawn.retry ? read.retry : press}
      {...(tile.kind === 'camera' && {
        picture: (
          <View style={{ aspectRatio: 16 / 9, borderRadius: radius.tile, overflow: 'hidden' }}>
            <KitCameraPicture
              deviceId={drawnDevice(tile, deviceId)}
              live="never"
              accessibilityLabel={drawn.data.title}
            />
          </View>
        ),
      })}
    />
  )
}

export function DeviceCardCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onReload } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const deviceId = widget.devices[0]
  const read = devices.find((one) => one.deviceId === deviceId)?.read
  const context: MapContext = {
    widget,
    size: { w, h },
    text,
    language,
    stale: stale && read !== undefined && read.status !== 'pending',
  }
  if (deviceId !== undefined && read?.status === 'ok') {
    return <Known {...props} deviceId={deviceId} tile={read.tile} context={context} />
  }
  const status =
    deviceId === undefined
      ? 'gone'
      : read?.status === 'ok'
        ? 'pending'
        : (read?.status ?? 'pending')
  const drawn = noCardDrawn(context, status)
  return <ListTile data={drawn.data} onMessage={drawn.retry ? onReload : pageTapOf(props)} />
}
