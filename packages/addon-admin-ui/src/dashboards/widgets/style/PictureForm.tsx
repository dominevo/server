/** A player as the cover of what it plays: the words and the controls over it, or under it. */
import { cn } from '@dominevo/ui-library'
import { type ReactNode, useContext } from 'react'
import { unitsOf } from '../../model/tile-controls'
import { Cover } from '../large/Cover'
import { Transport } from '../large/PlayerTile'
import { playingWords, useCover } from '../large/use-cover'
import { ControlsHidden } from '../TileCard'
import type { ControlProps } from './control-props'
import { PlayerRow } from './PlayerForm'
import { FIXED } from './parts'

/** From here there is room for the controls under the cover. */
const UNDER_ROWS = 3
const WIDE = 4

interface WordsProps {
  readonly title: string
  readonly under: string
  readonly problem: string | null
  /** They stand on a picture. */
  readonly over: boolean
}

function Words({ title, under, problem, over }: WordsProps): ReactNode {
  return (
    <div className="min-w-0 flex-1">
      <p
        className={cn(
          'truncate text-sm font-semibold leading-4.5',
          over ? 'text-neutral-on' : 'text-foreground',
        )}
      >
        {title}
      </p>
      <p
        role={problem === null ? undefined : 'status'}
        className={cn(
          'truncate text-xs leading-4',
          over ? 'text-neutral-on' : problem === null ? 'text-foreground-muted' : 'text-danger',
        )}
      >
        {problem ?? under}
      </p>
    </div>
  )
}

export function PictureForm(props: ControlProps): ReactNode {
  const { size, tile, commands, look, icon, name, nameHidden, line, problem } = props
  const cover = useCover(tile)
  const { title, under } = playingWords(cover.playing, name, nameHidden)
  // In the editor the actions of a selected widget take the place of the controls.
  const hidden = useContext(ControlsHidden)
  const hasControls = unitsOf(tile).length > 0
  const words = { title, under: under === '' ? line : under, problem }
  if (size.h < UNDER_ROWS) {
    // Beside the button there is room for one of the two: which player it is.
    const short = title === name || nameHidden ? words.under : name
    const over = cover.picture !== null && !cover.waits
    return (
      <div data-look={look} className="relative flex h-full bg-surface">
        <Cover cover={cover} icon={icon} plain />
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 flex min-h-17.5 items-end gap-2 p-3',
            over && 'bg-gradient-to-t from-scrim to-transparent pt-8',
          )}
        >
          <Words {...words} under={short} over={over} />
          {hasControls && !hidden && (
            <Transport tile={tile} commands={commands} className={FIXED} mainOnly />
          )}
        </div>
      </div>
    )
  }
  return (
    <div data-look={look} className="flex h-full flex-col bg-surface">
      <Cover cover={cover} icon={icon} />
      <div className="flex flex-col gap-2 p-3 pt-2.5">
        <Words {...words} over={false} />
        {hasControls && (
          <div className="flex h-11.5 gap-2">
            {!hidden && <PlayerRow tile={tile} commands={commands} wide={size.w >= WIDE} />}
          </div>
        )}
      </div>
    </div>
  )
}
