/**
 * HeatingScreen — the heating no room holds (groups with no member in a room, thermostats nobody put in a
 * room), pushed from the strip at the top of the Rooms section. A CCU that cannot list groups says why.
 */
import React from 'react'
import type { HeatingGroup, HeatingOverview } from '../ccu/ccu-schemas.js'
import { ActionButton } from './CcuUi.js'
import { PushedFrame } from './CcuScreens.js'
import type { RoomHeating } from './ccu-room-heating.js'
import { HeatingPanel } from './HeatingPanel.js'
import { useCcuT } from './use-ccu-t.js'

export function HeatingScreen({
  heating,
  overview,
  onBack,
  onEditGroup,
  onDeleteGroup,
  onNewGroup,
}: {
  readonly heating: RoomHeating
  readonly overview: HeatingOverview
  readonly onBack: () => void
  readonly onEditGroup: (group: HeatingGroup) => void
  readonly onDeleteGroup: (group: HeatingGroup) => void
  readonly onNewGroup: () => void
}): React.JSX.Element {
  const t = useCcuT()
  return (
    <PushedFrame
      title={t('app.rooms.heatingOutside')}
      subtitle={t('app.rooms.heatingOutsideBody')}
      onBack={onBack}
      testID="ccu-heating-screen"
    >
      {overview.groupsError === null ? (
        <ActionButton label={t('heating.newGroup')} icon="plus" onPress={onNewGroup} />
      ) : null}
      <HeatingPanel
        groupsError={overview.groupsError}
        groups={heating.groups}
        thermostats={heating.thermostats}
        onEdit={onEditGroup}
        onDelete={onDeleteGroup}
      />
    </PushedFrame>
  )
}
