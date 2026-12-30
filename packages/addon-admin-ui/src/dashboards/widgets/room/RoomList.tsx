/** The devices of one kind of a room, each with its own command, over the page. */
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@dominevo/ui-library'
import { type ReactNode, useContext, useMemo } from 'react'
import type { RoomDevice } from '../../model/room-tiles'
import { AutoListRow } from '../AutoListRow'
import { type WidgetTaps, WidgetTapsContext } from '../Tap'

const NO_NUMBER = { unit: '', decimals: null }
const nothing = (): void => undefined

export interface RoomListProps {
  readonly title: string
  readonly devices: readonly RoomDevice[]
  readonly onClose: () => void
}

export function RoomList({ title, devices, onClose }: RoomListProps): ReactNode {
  const taps = useContext(WidgetTapsContext)
  // The card of a device takes the place of this list, not a place under it.
  const leaving = useMemo<WidgetTaps | null>(
    () =>
      taps && {
        ...taps,
        openDevice: (deviceId) => {
          onClose()
          taps.openDevice(deviceId)
        },
      },
    [taps, onClose],
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="md" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <WidgetTapsContext.Provider value={leaving}>
            <ul>
              {devices.map(({ deviceId }) => (
                <AutoListRow
                  key={deviceId}
                  // No number is compared here: a row says how its device is.
                  kind="switch"
                  row={{ deviceId, room: null, value: null, pressed: false }}
                  number={NO_NUMBER}
                  opensCard
                  onPress={nothing}
                />
              ))}
            </ul>
          </WidgetTapsContext.Provider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
