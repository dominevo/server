/** The cell of a widget and what every tile starts with: its icon, its name and a line of state. */
import type { HeroTone } from '@dominevo/types'
import { cn, useDisplayIconResolver } from '@dominevo/ui-library'
import { type LucideIcon, SlidersHorizontal } from 'lucide-react'
import type { ReactNode, Ref } from 'react'

export const TONE_FILL: Readonly<Record<HeroTone, string>> = {
  success: 'bg-success-fill text-success-on',
  warning: 'bg-warning-fill text-warning-on',
  danger: 'bg-danger-fill text-danger-on',
  primary: 'bg-primary-fill text-primary-on',
  heat: 'bg-heat-fill text-heat-on',
  info: 'bg-info-fill text-info-on',
  muted: 'bg-surface-hover text-foreground-muted',
}

/** The colour without the fill: the device has it and is not lit (a thermostat that waits). */
const TONE_RING: Readonly<Record<HeroTone, string>> = {
  success: 'bg-surface text-success ring-2 ring-inset ring-success',
  warning: 'bg-surface text-warning ring-2 ring-inset ring-warning',
  danger: 'bg-surface text-danger ring-2 ring-inset ring-danger',
  primary: 'bg-surface text-primary-text ring-2 ring-inset ring-primary',
  heat: 'bg-surface text-heat ring-2 ring-inset ring-heat',
  info: 'bg-surface text-info ring-2 ring-inset ring-info',
  muted: TONE_FILL.muted,
}

/** The icon of a device: its tone and its lit are the hub's (planning#1639). */
export const toneClass = (tone: HeroTone, lit: boolean): string =>
  (lit ? TONE_FILL : TONE_RING)[tone]

export const UNKNOWN_ICON = 'border border-dashed border-foreground-subtle text-foreground-subtle'

export interface TileFrameProps {
  readonly ref?: Ref<HTMLDivElement>
  /** How the state is drawn: a specimen of what is known, for the specs and for styling. */
  readonly look: 'lit' | 'plain' | 'unknown' | 'offline' | 'missing'
  readonly icon: ReactNode
  readonly name: string
  /** Read out only: the line takes its place. */
  readonly nameHidden?: boolean | undefined
  readonly line: ReactNode
  /** At the end of the first line, whole: the name gives way to it. */
  readonly trailing?: ReactNode
  readonly children?: ReactNode
}

export function TileFrame(props: TileFrameProps): ReactNode {
  const { ref, look, icon, name, nameHidden = false, line, trailing, children } = props
  return (
    <div ref={ref} data-look={look} className="relative h-full bg-surface p-3">
      <div className="flex min-w-0 items-start gap-2.5">
        {icon}
        <div className="min-w-0 flex-1">
          <p
            className={
              nameHidden ? 'sr-only' : 'truncate text-sm font-semibold leading-4.5 text-foreground'
            }
          >
            {name}
          </p>
          <div
            className={cn(
              nameHidden
                ? 'text-sm font-semibold leading-9 text-foreground'
                : 'mt-0.5 text-xs leading-4 text-foreground-muted',
              // What is wrong is read whole: nothing else is in the cell.
              look === 'missing' || look === 'offline' ? 'line-clamp-3' : 'truncate',
            )}
          >
            {line}
          </div>
        </div>
        {trailing}
      </div>
      {children}
    </div>
  )
}

export interface IconTileProps {
  readonly icon: LucideIcon
  readonly className?: string
  /** 36, 40 or 44 px: larger where the icon stands by itself. */
  readonly size?: 'small' | 'medium' | 'large'
}

const ICON_SIZES: Readonly<Record<NonNullable<IconTileProps['size']>, string>> = {
  small: 'size-9 rounded-lg',
  medium: 'size-10 rounded-lg',
  large: 'size-11 rounded-xl',
}

export function IconTile({ icon: Icon, className, size = 'small' }: IconTileProps): ReactNode {
  return (
    <span
      className={cn(
        'grid shrink-0 place-items-center',
        ICON_SIZES[size],
        className ?? TONE_FILL.muted,
      )}
    >
      <Icon className={size === 'small' ? 'size-4.5' : 'size-5'} aria-hidden />
    </span>
  )
}

/**
 * The icon of a stored key, or of the next one: a key without a glyph (or not loaded yet) is passed
 * over, and none at all is drawn as a control.
 */
export function useIcon(...keys: readonly (string | undefined)[]): LucideIcon {
  const iconOf = useDisplayIconResolver()
  for (const key of keys) {
    const icon = key === undefined ? null : iconOf(key)
    if (icon) return icon
  }
  return SlidersHorizontal
}
