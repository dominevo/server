/**
 * A device in one cell: its icon with the tone of the hub, and one line under it. The line is the
 * value, or the name where that was chosen; the other of the two is read out.
 */
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import type { TileReadingWords } from '../model/second-reading'
import { ReadingLine } from './ReadingLine'
import type { TileFrameProps } from './TileFrame'

/** Longer than this, the line is written smaller and may take two rows. */
const SHORT_LENGTH = 8

export interface CompactTileProps {
  readonly look: TileFrameProps['look']
  readonly icon: ReactNode
  readonly name: string
  /** Its state in words. */
  readonly value: string
  readonly line: 'value' | 'name'
  /** Its state and a number beside it, under its name, where they fit. */
  readonly reading?: TileReadingWords | null | undefined
  /** In the place of the line, when it can be pressed. */
  readonly children?: ReactNode
}

export function CompactTile(props: CompactTileProps): ReactNode {
  const { look, icon, name, value, line, reading, children } = props
  const [seen, heard] = line === 'name' ? [name, value] : [value, name]
  const known = look === 'lit' || look === 'plain'
  const said = (
    <div
      className={cn(
        'text-center font-semibold',
        known && 'max-w-full',
        known ? 'text-foreground' : 'text-foreground-muted',
        !known
          ? // The words for it are long in some languages, and one of them must fit in a row.
            '-mx-1 line-clamp-2 text-caption leading-3.5'
          : line === 'value' && seen.length <= SHORT_LENGTH
            ? 'truncate text-sm leading-4.5'
            : 'line-clamp-2 break-words text-label leading-3.75',
      )}
    >
      {children ?? seen}
    </div>
  )
  return (
    <div
      data-look={look}
      className="flex h-full flex-col items-center justify-center gap-1.5 bg-surface p-1.5"
    >
      {icon}
      <span className="sr-only">{heard}</span>
      {reading ? (
        <ReadingLine name={name} reading={reading}>
          {said}
        </ReadingLine>
      ) : (
        said
      )}
    </div>
  )
}
