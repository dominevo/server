/** The tile a drawing is for, with the callbacks of what it offers. */
import type { ReactElement } from 'react'
import type { TileHandlers } from '../commands/handlers'
import type { Drawn } from '../map/drawn'
import { AlarmTile } from '../tiles/AlarmTile'
import { BaseTile } from '../tiles/BaseTile'
import { BlindsTile } from '../tiles/BlindsTile'
import { CameraTile } from '../tiles/CameraTile'
import { ClimateTile } from '../tiles/ClimateTile'
import { ControlClimateTile } from '../tiles/ControlClimateTile'
import { ControlTile } from '../tiles/ControlTile'
import { LightsTile } from '../tiles/LightsTile'
import { LockTile } from '../tiles/LockTile'
import { MediaTile } from '../tiles/MediaTile'
import type { KeyPresses } from '../tiles/QuickKey'
import { QuickTile } from '../tiles/QuickTile'
import { RemoteTile } from '../tiles/RemoteTile'
import { RoomTile } from '../tiles/RoomTile'
import { SliderTile } from '../tiles/SliderTile'
import { ValueTile } from '../tiles/ValueTile'

interface TileViewProps {
  readonly drawn: Drawn
  readonly handlers: TileHandlers
  /** What the keys of a remote-style tile do; a cell that draws no device has none. */
  readonly keys?: KeyPresses
}

const NO_KEYS: KeyPresses = { inert: true, down: () => {}, up: () => {}, tap: () => {} }

export function TileView({ drawn, handlers, keys }: TileViewProps): ReactElement {
  const { onPress, onSet, onStep, onToggle, onButton, onAsk, onOpen, onLongPress, openLabel } =
    handlers
  const hold = { onLongPress, openLabel }
  switch (drawn.kind) {
    case 'base':
      return <BaseTile data={drawn.data} {...hold} onPress={onPress} />
    case 'lock':
      return <LockTile data={drawn.data} {...hold} onAsk={onAsk} />
    case 'slider':
      return <SliderTile data={drawn.data} {...hold} onPress={onPress} onSet={onSet} />
    case 'value':
      return <ValueTile data={drawn.data} {...hold} />
    case 'climate':
      return <ClimateTile data={drawn.data} {...hold} onStep={onStep} />
    case 'blinds':
      return <BlindsTile data={drawn.data} {...hold} onPress={onPress} />
    case 'control':
    case 'lights-control':
      return (
        <ControlTile
          data={drawn.data}
          {...hold}
          onPress={onPress}
          onSet={onSet}
          onButton={onButton}
        />
      )
    case 'control-climate':
      return <ControlClimateTile data={drawn.data} {...hold} onButton={onButton} />
    case 'lights':
      return <LightsTile data={drawn.data} onToggle={onToggle} onOpen={onOpen} />
    case 'room':
      return (
        <RoomTile data={drawn.data} onPress={onPress} openLabel={openLabel} onButton={onButton} />
      )
    case 'alarm':
      return <AlarmTile data={drawn.data} {...hold} onAsk={onAsk} />
    case 'media':
      return <MediaTile data={drawn.data} {...hold} onButton={onButton} />
    case 'remote':
      return <RemoteTile data={drawn.data} {...hold} />
    case 'quick':
      return <QuickTile data={drawn.data} {...hold} onPress={onPress} keys={keys ?? NO_KEYS} />
    case 'camera':
      // Another camera in the same place starts as a still.
      return (
        <CameraTile
          key={drawn.data.deviceId}
          data={drawn.data}
          onPress={onPress}
          onLongPress={onLongPress}
        />
      )
  }
}
