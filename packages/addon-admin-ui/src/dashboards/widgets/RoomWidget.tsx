/** A room: how it is, all its lights in one button, and its lights, climate and covers in large. */
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { lampsSummary } from '../model/lamps'
import { tenths } from '../model/tenths'
import { OfRoom, type ReadRoom } from './room/OfRoom'
import { PowerPad } from './room/PowerPad'
import { RoomChips } from './room/RoomChips'
import { RoomLine } from './room/RoomLine'
import { roomPartsOf } from './room/room-parts'
import { useRoomText } from './room/room-words'
import { useGroupCommands } from './room/use-group-commands'
import { ControlsHidden } from './TileCard'
import { IconTile, TileFrame, TONE_FILL, useIcon } from './TileFrame'
import { type SizedWidgetProps, textSetting } from './widget-props'

interface RoomTileProps extends ReadRoom {
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
}

function RoomTile({ room, devices, unread, title, look }: RoomTileProps): ReactNode {
  const { t, i18n } = useTranslation()
  const commands = useGroupCommands()
  const roomText = useRoomText()
  const hidden = useContext(ControlsHidden)
  const icon = useIcon(look?.icon, room.icon, 'house')
  const parts = roomPartsOf(devices, (value) => tenths(value, i18n.language))
  const { lamps, climates, shades } = parts
  const isEmpty = lamps.length + climates.length + shades.length === 0
  const text = roomText(parts, unread)
  return (
    <TileFrame
      look="plain"
      icon={
        <IconTile icon={icon} className={look?.accent ? TONE_FILL[look.accent] : TONE_FILL.muted} />
      }
      name={title ?? room.name}
      nameHidden={look?.title === 'hidden'}
      line={
        <RoomLine
          problem={commands.problem}
          text={text === '' && isEmpty ? t('dashboards.room.noControls') : text}
        />
      }
      trailing={
        !hidden && (
          <PowerPad
            lamps={lamps}
            summary={lampsSummary(lamps)}
            commands={commands}
            className="shrink-0"
          />
        )
      }
    >
      {!hidden && (
        <div className="absolute inset-x-3 top-17 bottom-3">
          {isEmpty && text !== '' ? (
            <p className="text-xs text-foreground-muted">{t('dashboards.room.noControls')}</p>
          ) : (
            <RoomChips parts={parts} commands={commands} />
          )}
        </div>
      )}
    </TileFrame>
  )
}

export function RoomWidget({ widget }: SizedWidgetProps): ReactNode {
  return (
    <OfRoom widget={widget}>
      {(read) => <RoomTile {...read} title={textSetting(widget, 'title')} look={widget.look} />}
    </OfRoom>
  )
}
