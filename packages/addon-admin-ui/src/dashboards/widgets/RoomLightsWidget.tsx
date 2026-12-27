/** The lights of a room: how many are on, one button and one brightness for all of them. */
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { ValueBar } from '@dominevo/ui-library'
import { Power } from 'lucide-react'
import { type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { OfRoom, type ReadRoom } from './room/OfRoom'
import { brightnessAsks, lampsOf, lampsSummary } from './room/lamps'
import { lampsFill, PowerPad } from './room/PowerPad'
import { useLampsText } from './room/room-words'
import { RoomLine } from './room/RoomLine'
import { useGroupCommands } from './room/use-group-commands'
import { useHeldLevel } from './room/use-held-level'
import { ControlsHidden } from './TileCard'
import { IconTile, TileFrame, TONE_FILL, useIcon } from './TileFrame'
import { withUnit } from './tenths'
import { type SizedWidgetProps, textSetting } from './widget-props'

const NEUTRAL = 'bg-neutral-fill text-neutral-on'

interface LightsTileProps extends ReadRoom {
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
}

function LightsTile({ room, devices, unread, title, look }: LightsTileProps): ReactNode {
  const { t, i18n } = useTranslation()
  const commands = useGroupCommands()
  const lampsText = useLampsText()
  const hidden = useContext(ControlsHidden)
  const icon = useIcon(look?.icon, 'lamp', 'lightbulb')
  const lamps = lampsOf(devices)
  const summary = lampsSummary(lamps)
  const { brightness, on } = summary
  const level = useHeldLevel(brightness?.value ?? null)
  const lit = on > 0
  const fill = lampsFill(lamps)
  const label = t('dashboards.room.brightness')
  const askLevel = async (value: number): Promise<boolean> => {
    const asks = brightnessAsks(lamps, value, label)
    if (asks.length === 0) return false
    const failed = commands.askEach(asks)
    level.hold(
      value,
      failed.then((count) => (count === 0 ? 'all' : 'some')),
    )
    return (await failed) < asks.length
  }
  const colour = look?.accent && lit ? TONE_FILL[look.accent] : fill
  return (
    <TileFrame
      look={lamps.length === 0 ? 'missing' : lit ? 'lit' : 'plain'}
      icon={<IconTile icon={icon} className={colour ?? TONE_FILL.muted} />}
      name={title ?? t('dashboards.room.lightsOf', { room: room.name })}
      nameHidden={look?.title === 'hidden'}
      line={<RoomLine problem={commands.problem} text={lampsText(summary, unread)} />}
      trailing={
        !hidden &&
        brightness && (
          <PowerPad
            lamps={lamps}
            summary={summary}
            commands={commands}
            icon={Power}
            className="shrink-0"
          />
        )
      }
    >
      {!hidden && lamps.length > 0 && (
        <div className="absolute inset-x-3 top-17 bottom-3 grid">
          {brightness ? (
            <ValueBar
              ariaLabel={label}
              value={level.value}
              min={0}
              max={100}
              step={1}
              valueText={(value) => withUnit(value, '%', i18n.language)}
              handle
              fillClassName={fill ?? NEUTRAL}
              disabled={!commands.connected}
              readOnly={brightness.lamps.length === 0}
              onCommit={askLevel}
              className="h-full"
            />
          ) : (
            <PowerPad
              lamps={lamps}
              summary={summary}
              commands={commands}
              icon={Power}
              words="beside"
            />
          )}
        </div>
      )}
    </TileFrame>
  )
}

export function RoomLightsWidget({ widget }: SizedWidgetProps): ReactNode {
  return (
    <OfRoom widget={widget}>
      {(read) => <LightsTile {...read} title={textSetting(widget, 'title')} look={widget.look} />}
    </OfRoom>
  )
}
