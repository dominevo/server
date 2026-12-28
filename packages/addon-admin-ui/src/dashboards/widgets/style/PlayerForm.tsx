/** A player without its cover: what it plays, its transport and its volume. */
import { Volume2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { stepperOf } from '../large/large-form'
import { Mute, Transport, Volume } from '../large/PlayerTile'
import { muteOf } from '../large/player-parts'
import { RemotePad } from '../large/TilePads'
import { usePlaying } from '../large/use-playing'
import type { ControlProps } from './control-props'
import { Block, FIXED, IN_ROW, Strip, Three } from './parts'

const WIDE = 4

export function PlayerForm(control: ControlProps): ReactNode {
  const { size, tile, commands, look, name, line } = control
  const { playing } = usePlaying(tile)
  const title = playing?.title ?? null
  const shown: ControlProps =
    title === null ? control : { ...control, name: title, nameHidden: false, line: name }
  const wide = size.w >= WIDE
  const hasVolume = stepperOf(tile, 'level') !== undefined
  // Beside the volume there is room for the tracks and what is between them: the rest is on the card.
  const few = !wide || (size.h === 1 && hasVolume)
  const transport = (className: string): ReactNode => (
    <>
      <Transport tile={tile} commands={commands} className={className} plain few={few} />
      {tile.remote === true && !few && <RemotePad commands={commands} className={className} />}
    </>
  )
  const volume = hasVolume && (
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
  if (size.h === 1) {
    // The name of the player gives way to what it plays.
    const value = title === null ? line : wide ? name : ''
    return (
      <Strip control={shown} value={value}>
        {wide && hasVolume ? transport(FIXED) : <Three>{transport(IN_ROW)}</Three>}
        {wide && volume}
      </Strip>
    )
  }
  return (
    <Block control={shown} look={look}>
      <div className="flex min-h-0 flex-1">
        <Three>{transport(IN_ROW)}</Three>
      </div>
      {volume && <div className="flex min-h-0 flex-1 gap-2">{volume}</div>}
    </Block>
  )
}
