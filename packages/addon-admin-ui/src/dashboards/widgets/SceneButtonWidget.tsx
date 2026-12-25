import type { DeviceTile } from '@dominevo/types'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TileCard, TileOfDevice } from './TileCard'
import { type CoreWidgetProps, textSetting } from './widget-props'

const KIND_KEYS: Readonly<Record<string, string>> = {
  scene: 'dashboards.tile.kind.scene',
  script: 'dashboards.tile.kind.script',
}

/** Ready or never reported, a scene has no state to tell: the line says what it is. */
const withoutState = (tile: DeviceTile): DeviceTile =>
  tile.kind === 'action' && tile.state === 'ready' ? { ...tile, state: 'unknown' } : tile

export function SceneButtonWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) => (
        <TileCard
          deviceId={deviceId}
          tile={withoutState(tile)}
          title={title}
          look={widget.look}
          restingLine={
            tile.kind === 'action'
              ? t(KIND_KEYS[tile.role] ?? 'dashboards.tile.kind.button')
              : undefined
          }
        />
      )}
    </TileOfDevice>
  )
}
