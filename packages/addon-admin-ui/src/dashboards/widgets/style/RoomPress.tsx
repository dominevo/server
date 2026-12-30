/** A widget of a room has no card of a device: a press on it opens the devices it is of. */
import type { DashboardWidget } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoomDevice } from '../../model/room-tiles'
import { PressTarget, usePress } from '../press'
import { RoomList } from '../room/RoomList'
import { CellCardContext, type Opening, WidgetTapsContext } from '../Tap'

export interface RoomPressProps {
  readonly widget: DashboardWidget
  readonly name: string
  readonly devices: readonly RoomDevice[]
  /** Given what opens them; `null` where nothing does. */
  readonly children: (open: (() => void) | null) => ReactNode
}

export function RoomPress({ widget, name, devices, children }: RoomPressProps): ReactNode {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  // In the editor a widget is a picture of itself.
  const inEditor = useContext(WidgetTapsContext) === null
  const open = inEditor || devices.length === 0 ? null : () => setOpen(true)
  const opening: Opening | null = open && { label: t('dashboards.room.openList', { name }), open }
  // Set to do something else, a press does that; a long one on a cell that is a button never does.
  const pressed = widget.tap === undefined ? opening : null
  const press = usePress(() => pressed?.open())
  return (
    <>
      <div
        className={cn('relative h-full', pressed && 'cursor-pointer')}
        {...(pressed !== null && press)}
      >
        <CellCardContext.Provider value={opening}>{children(open)}</CellCardContext.Provider>
        {pressed && (
          <PressTarget label={pressed.label} onPress={pressed.open} className="rounded-2xl" />
        )}
      </div>
      {isOpen && <RoomList title={name} devices={devices} onClose={() => setOpen(false)} />}
    </>
  )
}
