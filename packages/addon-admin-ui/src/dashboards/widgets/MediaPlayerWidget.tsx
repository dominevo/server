import type { ReactNode } from 'react'
import { DeviceTileWidget } from './DeviceTileWidget'
import type { CoreWidgetProps } from './widget-props'

/** The hub sends the transport, the volume and the sources as the controls of the tile. */
export function MediaPlayerWidget(props: CoreWidgetProps): ReactNode {
  return <DeviceTileWidget {...props} />
}
