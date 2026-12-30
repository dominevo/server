/** The lights of a room with a style: how many are on, one button and one brightness for all of them. */
import { ValueBar } from '@dominevo/ui-library'
import { List, Power } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type LampsSummary, lampsOf, lampsSummary } from '../../model/lamps'
import type { RoomDevice } from '../../model/room-tiles'
import { withUnit } from '../../model/tenths'
import { Pad } from '../large/Pad'
import { OfRoom, type ReadRoom } from '../room/OfRoom'
import { lampsFill, PowerPad } from '../room/PowerPad'
import { useLampsText } from '../room/room-words'
import { useGroupCommands } from '../room/use-group-commands'
import { useLampsLevel } from '../room/use-lamps-level'
import { IconTile, type IconTileProps, TONE_FILL, useIcon } from '../TileFrame'
import { textSetting } from '../widget-props'
import { CellFace } from './CellFace'
import { BesideColumn, Block, FIXED, Strip } from './parts'
import type { RoomFormProps } from './RoomForm'
import { RoomPress } from './RoomPress'
import { SimpleView } from './SimpleTile'
import { WholeButton } from './WholeButton'

const WIDE = 4
const NEUTRAL = 'bg-neutral-fill text-neutral-on'

interface LightsProps extends Pick<RoomFormProps, 'size'> {
  readonly lamps: readonly RoomDevice[]
  readonly summary: LampsSummary
  readonly unread: number
  readonly name: string
  readonly nameHidden: boolean
  readonly iconAt: (size: IconTileProps['size']) => ReactNode
  /** Opens the lights one by one. */
  readonly openList: (() => void) | null
}

/** "3 of 5"; without lights, or when none of them answers, there is nothing to count. */
const isCounted = ({ total, silent }: LampsSummary): boolean => total > 0 && silent < total

function SimpleLights(props: LightsProps): ReactNode {
  const { summary, unread, size, name, nameHidden, iconAt } = props
  const { t } = useTranslation()
  const lampsText = useLampsText()
  const { on, total, silent } = summary
  const line = lampsText(summary, unread)
  const counted = isCounted(summary)
  const short = t('dashboards.room.outOf', { count: on, total })
  // The rest of the line, after what stands large.
  const others = lampsText(summary, unread).split(', ').slice(1)
  const none = t(total === 0 ? 'dashboards.tile.unavailable' : 'dashboards.room.noAnswer')
  return (
    <SimpleView
      state={!counted ? 'unknown' : on > 0 ? 'lit' : 'plain'}
      texts={
        size.w === 1
          ? { short: line, line, rest: '', cell: counted ? short : none }
          : {
              short,
              line,
              rest: [
                t(on > 0 ? 'dashboards.room.lit' : 'dashboards.room.unlit'),
                ...(silent > 0 || unread > 0 ? others : []),
              ].join(', '),
            }
      }
      icon={iconAt}
      name={name}
      nameHidden={nameHidden}
      size={size}
      oneCell="value"
      wrap
    />
  )
}

function LightsControls(props: LightsProps): ReactNode {
  const { lamps, summary, unread, size, name, nameHidden, iconAt, openList } = props
  const { t, i18n } = useTranslation()
  const commands = useGroupCommands()
  const lampsText = useLampsText()
  const { brightness, power, on, total } = summary
  const level = useLampsLevel(lamps, brightness, commands)
  const fill = lampsFill(lamps)
  // Nothing this person can press, or nobody knows how they are.
  if (!isCounted(summary) || (power === null && brightness === null))
    return <SimpleLights {...props} />
  const count = t('dashboards.room.outOf', { count: on, total })
  const look = on > 0 ? 'lit' : 'plain'
  const { problem } = commands
  if (size.w === 1) {
    if (power === null) return <SimpleLights {...props} />
    const label = t(power.turnsOn ? 'dashboards.room.allOn' : 'dashboards.room.allOff')
    return (
      <WholeButton
        label={`${name}, ${lampsText(summary, unread)}: ${label}`}
        fill={fill}
        disabled={commands.blocked}
        onPress={() => void commands.askAll(power.asks)}
        className="flex-col items-center justify-center gap-1.5 p-1.5"
      >
        <CellFace icon={Power} words={count} problem={problem} />
      </WholeButton>
    )
  }
  const bar = brightness && (
    <ValueBar
      ariaLabel={level.label}
      orientation={size.w < WIDE && size.h > 1 ? 'vertical' : 'horizontal'}
      value={level.value}
      min={0}
      max={100}
      step={1}
      valueText={(value) => withUnit(value, '%', i18n.language)}
      handle
      fillClassName={fill ?? NEUTRAL}
      disabled={!commands.connected}
      readOnly={brightness.lamps.length === 0}
      onCommit={level.ask}
      className="h-full"
    />
  )
  const button = (className: string, words?: 'beside'): ReactNode => (
    <PowerPad
      lamps={lamps}
      summary={summary}
      commands={commands}
      icon={Power}
      words={words}
      className={className}
    />
  )
  if (size.h === 1) {
    return (
      <Strip control={{ name, nameHidden, value: count, problem, look }}>
        {button(bar ? FIXED : 'min-h-11 min-w-0 flex-1', bar ? undefined : 'beside')}
        {bar && <div className="min-w-0 flex-1">{bar}</div>}
      </Strip>
    )
  }
  return (
    <Block
      wrap
      look={look}
      control={{
        icon: iconAt('small'),
        name,
        nameHidden,
        line: lampsText(summary, unread),
        problem,
      }}
    >
      <BesideColumn bar={bar ?? button('size-full', size.w < WIDE ? undefined : 'beside')}>
        {bar && button('min-h-11 flex-1')}
        <Pad
          icon={List}
          label={t('dashboards.room.oneByOne')}
          className="min-h-11 flex-1"
          disabled={openList === null}
          onPress={() => openList?.()}
        />
      </BesideColumn>
    </Block>
  )
}

function LightsOf({ widget, size, drawnIn, room, devices, unread }: RoomFormProps & ReadRoom) {
  const { t } = useTranslation()
  const { look } = widget
  const icon = useIcon(look?.icon, 'lamp', 'lightbulb')
  const lamps = lampsOf(devices)
  const summary = lampsSummary(lamps)
  const title = textSetting(widget, 'title')
  const wholeName = title ?? t('dashboards.room.lightsOf', { room: room.name })
  // In two columns there is no room for more than the room: the lamp and the count say the rest.
  const name = title ?? (size.w === 2 ? room.name : wholeName)
  const colour =
    summary.on === 0 ? undefined : look?.accent ? TONE_FILL[look.accent] : lampsFill(lamps)
  const Form = drawnIn === 'simple' ? SimpleLights : LightsControls
  return (
    <RoomPress widget={widget} name={wholeName} devices={lamps}>
      {(openList) => (
        <Form
          lamps={lamps}
          summary={summary}
          unread={unread}
          size={size}
          name={name}
          nameHidden={look?.title === 'hidden'}
          openList={openList}
          iconAt={(iconSize) => (
            <IconTile icon={icon} className={colour ?? TONE_FILL.muted} size={iconSize} />
          )}
        />
      )}
    </RoomPress>
  )
}

export const RoomLightsForm = (props: RoomFormProps): ReactNode => (
  <OfRoom widget={props.widget} size={props.size}>
    {(read) => <LightsOf {...props} {...read} />}
  </OfRoom>
)
