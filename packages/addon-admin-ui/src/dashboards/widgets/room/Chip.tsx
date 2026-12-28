/** One of the large tiles of a room: pressed whole, or with the control of its only device in it. */
import { Button, cn } from '@dominevo/ui-library'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

const BOX = 'flex min-w-0 flex-col items-center justify-center rounded-xl'
const PLAIN = 'bg-surface-hover text-foreground'
/** Nobody knows how it is: neither lit nor off. */
const UNKNOWN = 'border border-dashed border-foreground-subtle text-foreground-muted'

interface Said {
  readonly icon: LucideIcon
  readonly words: string
}

interface WordsProps extends Said {
  readonly small?: boolean
  readonly tight?: boolean | undefined
  readonly about?: string | undefined
}

function Words(props: WordsProps): ReactNode {
  const { icon: Icon, words, small = false, tight = false, about } = props
  return (
    <span
      className={cn(
        'flex max-w-full items-center justify-center font-semibold tabular-nums',
        small ? 'h-6 shrink-0 gap-1.5 text-xs' : 'flex-col',
        // The words of a lit light are as wide as a third of two cells.
        !small && (tight ? 'gap-1 text-caption' : 'gap-1.5 text-sm'),
      )}
    >
      <Icon className={cn('shrink-0', small ? 'size-4' : 'size-5')} aria-hidden />
      <span
        className={cn(
          'max-w-full',
          // "2 on" goes in two rows before it is cut.
          tight ? 'line-clamp-2 text-center leading-3.75' : 'truncate',
        )}
      >
        {words}
      </span>
      {about !== undefined && (
        <span className="-mt-1 max-w-full truncate text-xs font-normal">{about}</span>
      )}
    </span>
  )
}

export interface ChipProps extends Said {
  /** What a press does, for a screen reader. */
  readonly label: string
  readonly fill?: string | undefined
  readonly unknown?: boolean
  /** Its words whole, for a screen reader, where they are written short. */
  readonly spoken?: string | undefined
  /** What it is of, under its words. */
  readonly about?: string | undefined
  /** In a narrow place. */
  readonly tight?: boolean | undefined
  readonly disabled?: boolean
  readonly onPress: () => void
}

export function Chip(props: ChipProps): ReactNode {
  const { icon, words, label, fill, unknown = false, disabled, onPress } = props
  const { spoken = words, about, tight } = props
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={`${label}, ${spoken}`}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        BOX,
        'cursor-pointer transition-colors disabled:cursor-default disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        tight ? 'px-0.5' : 'px-1',
        unknown ? UNKNOWN : (fill ?? cn(PLAIN, 'hover:bg-border')),
      )}
    >
      <Words icon={icon} words={words} about={about} tight={tight} />
    </Button>
  )
}

export interface ButtonsChipProps extends Said {
  readonly fill?: string | undefined
  readonly children: ReactNode
}

/** Filled whole, with buttons at its foot. */
export function ButtonsChip(props: ButtonsChipProps): ReactNode {
  const { icon, words, fill, children } = props
  return (
    <div className={cn(BOX, 'justify-between pt-3', fill ?? PLAIN)}>
      <Words icon={icon} words={words} />
      <div className="flex w-full">{children}</div>
    </div>
  )
}

export interface BarChipProps extends Said {
  readonly children: ReactNode
}

/** The words over a bar: on it they would lie half on its fill and half beside it. */
export function BarChip({ icon, words, children }: BarChipProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <Words icon={icon} words={words} small />
      <div className="min-h-0 w-full flex-1">{children}</div>
    </div>
  )
}
