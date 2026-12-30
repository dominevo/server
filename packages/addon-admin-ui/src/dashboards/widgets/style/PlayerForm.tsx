/** A player without its cover: what it plays, its transport and its volume. */
import { Volume2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { stepperOf } from '../../model/large-form'
import type { LargeProps } from '../large/BarControls'
import { Mute, Transport, Volume } from '../large/PlayerTile'
import { muteOf } from '../large/player-parts'
import { RemotePad } from '../large/TilePads'
import { usePlaying } from '../large/use-playing'
import type { ControlProps } from './control-props'
import { Block, FIXED, IN_ROW, Strip, Three } from './parts'

const WIDE = 4

type PlayerProps = Pick<LargeProps, 'tile' | 'commands'>

const hasVolume = ({ tile }: PlayerProps): boolean => stepperOf(tile, 'level') !== undefined

interface KeysProps extends PlayerProps {
  /** Only the tracks and what is between them: the rest is on the card. */
  readonly few: boolean
  readonly className: string
}

const Keys = ({ tile, commands, few, className }: KeysProps): ReactNode => (
  <>
    <Transport tile={tile} commands={commands} className={className} plain few={few} />
    {tile.remote === true && !few && <RemotePad commands={commands} className={className} />}
  </>
)

interface RowProps extends PlayerProps {
  readonly wide: boolean
}

function Loudness({ tile, commands, wide }: RowProps): ReactNode {
  return (
    <>
      {wide &&
        (muteOf(tile).length > 0 ? (
          <Mute tile={tile} commands={commands} className={FIXED} />
        ) : (
          <Volume2 className="size-4.5 shrink-0 self-center text-foreground-muted" aria-hidden />
        ))}
      <Volume tile={tile} commands={commands} className="h-full" />
    </>
  )
}

/** All of it in one row: a narrow one has no room for the volume. */
export function PlayerRow(props: RowProps): ReactNode {
  const { wide, ...player } = props
  const beside = wide && hasVolume(player)
  const few = !wide || beside
  return (
    <>
      {beside ? (
        <Keys {...player} few={few} className={FIXED} />
      ) : (
        <Three>
          <Keys {...player} few={few} className={IN_ROW} />
        </Three>
      )}
      {beside && <Loudness {...props} />}
    </>
  )
}

export function PlayerForm(control: ControlProps): ReactNode {
  const { size, tile, commands, look, name, line } = control
  const { playing } = usePlaying(tile)
  const title = playing?.title ?? null
  const shown: ControlProps =
    title === null ? control : { ...control, name: title, nameHidden: false, line: name }
  const wide = size.w >= WIDE
  const player = { tile, commands }
  if (size.h === 1) {
    // The name of the player gives way to what it plays.
    const value = title === null ? line : wide ? name : ''
    return (
      <Strip control={shown} value={value}>
        <PlayerRow {...player} wide={wide} />
      </Strip>
    )
  }
  return (
    <Block control={shown} look={look}>
      <div className="flex min-h-0 flex-1">
        <Three>
          <Keys {...player} few={!wide} className={IN_ROW} />
        </Three>
      </div>
      {hasVolume(player) && (
        <div className="flex min-h-0 flex-1 gap-2">
          <Loudness {...player} wide={wide} />
        </div>
      )}
    </Block>
  )
}
