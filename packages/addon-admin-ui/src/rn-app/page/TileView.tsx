/** The tile a drawing is for. No callback is given: the app sends nothing yet. */
import type { ReactElement } from 'react'
import type { Drawn } from '../map/drawn'
import { AlarmTile } from '../tiles/AlarmTile'
import { BaseTile } from '../tiles/BaseTile'
import { BlindsTile } from '../tiles/BlindsTile'
import { CameraTile } from '../tiles/CameraTile'
import { ClimateTile } from '../tiles/ClimateTile'
import { LightsTile } from '../tiles/LightsTile'
import { LockTile } from '../tiles/LockTile'
import { MediaTile } from '../tiles/MediaTile'
import { SliderTile } from '../tiles/SliderTile'
import { ValueTile } from '../tiles/ValueTile'

interface TileViewProps {
  readonly drawn: Drawn
}

export function TileView({ drawn }: TileViewProps): ReactElement {
  switch (drawn.kind) {
    case 'base':
      return <BaseTile data={drawn.data} />
    case 'lock':
      return <LockTile data={drawn.data} />
    case 'slider':
      return <SliderTile data={drawn.data} />
    case 'value':
      return <ValueTile data={drawn.data} />
    case 'climate':
      return <ClimateTile data={drawn.data} />
    case 'blinds':
      return <BlindsTile data={drawn.data} />
    case 'lights':
      return <LightsTile data={drawn.data} />
    case 'alarm':
      return <AlarmTile data={drawn.data} />
    case 'media':
      return <MediaTile data={drawn.data} />
    case 'camera':
      // Another camera in the same place starts as a still.
      return <CameraTile key={drawn.data.deviceId} data={drawn.data} />
  }
}
