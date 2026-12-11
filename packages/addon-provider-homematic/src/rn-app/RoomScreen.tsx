/**
 * RoomScreen — one room, pushed from the Rooms table: the channels it holds (edit them), and the heating
 * of the room (its groups and thermostats). Rename and Delete sit behind the toolbar's `⋯`; each write
 * asks first and a delete returns to the table.
 */
import React from 'react'
import type { CcuRoom, HeatingGroup } from '../ccu/ccu-schemas.js'
import { endpointLabel } from '../ui/link-labels.js'
import { ActionButton, Block, CardRow, Muted } from './CcuUi.js'
import { PushedFrame } from './CcuScreens.js'
import type { RoomHeating } from './ccu-room-heating.js'
import { HeatingPanel } from './HeatingPanel.js'
import { useCcuT } from './use-ccu-t.js'

export function RoomScreen({
  room,
  heating,
  heatingReady,
  groupsError,
  onBack,
  onRename,
  onDelete,
  onEditChannels,
  onEditGroup,
  onDeleteGroup,
  onNewGroup,
}: {
  readonly room: CcuRoom
  readonly heating: RoomHeating
  /** The heating read answered; until then the heating blocks are not drawn (not-yet-known is not "none"). */
  readonly heatingReady: boolean
  /** Why the CCU could not list its groups; `null` when it could (a new group is then possible). */
  readonly groupsError: string | null
  readonly onBack: () => void
  readonly onRename: () => void
  readonly onDelete: () => void
  readonly onEditChannels: () => void
  readonly onEditGroup: (group: HeatingGroup) => void
  readonly onDeleteGroup: (group: HeatingGroup) => void
  readonly onNewGroup: () => void
}): React.JSX.Element {
  const t = useCcuT()
  return (
    <PushedFrame
      title={room.name}
      subtitle={t('app.rooms.channelsCount', { count: room.channels.length })}
      onBack={onBack}
      actions={[
        { id: 'rename', icon: 'pencil', label: t('rooms.rename'), onPress: onRename },
        { id: 'delete', icon: 'trash', label: t('rooms.delete'), onPress: onDelete },
      ]}
      testID="ccu-room-screen"
    >
      <Block title={t('rooms.colChannels')}>
        <CardRow first>
          <Muted
            text={
              room.channels.length === 0
                ? t('app.room.noChannels')
                : room.channels.map(endpointLabel).join(', ')
            }
          />
          <ActionButton label={t('rooms.editChannels')} tone="neutral" onPress={onEditChannels} />
        </CardRow>
      </Block>
      {heatingReady ? (
        <>
          <HeatingPanel
            groupsError={groupsError}
            groups={heating.groups}
            thermostats={heating.thermostats}
            onEdit={onEditGroup}
            onDelete={onDeleteGroup}
          />
          {groupsError === null ? (
            <ActionButton label={t('heating.newGroup')} icon="plus" onPress={onNewGroup} />
          ) : null}
        </>
      ) : null}
    </PushedFrame>
  )
}
