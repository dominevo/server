/**
 * One quick chip as it is drawn: a pill lower than the place a finger has, a bare glyph in the colour
 * of the state, a name that shortens and a value that never does. What asks to be seen is filled whole.
 */
import type { HeroTone } from '@dominevo/types'
import { cn } from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ChipFace } from '../../model/chip-face'
import { useIcon } from '../../widgets/TileFrame'

const GLYPH: Readonly<Record<HeroTone, string>> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  primary: 'text-primary-text',
  heat: 'text-heat',
  info: 'text-info',
  muted: 'text-foreground-muted',
}

// The warning fill of the light theme is a dark amber: dark words on it, as on the phone.
const FILLED = {
  warning: 'bg-warning-fill text-warning-on [.light_&]:text-foreground',
  danger: 'bg-danger-fill text-danger-on',
} as const

export interface ChipPillProps {
  readonly face: ChipFace
  /** A key of the icon catalogue: what a press runs. Absent: a press opens. */
  readonly mark?: string | undefined
  readonly busy?: boolean
  /** The values are from before. */
  readonly stale?: boolean
  /** Chosen in the editor. */
  readonly selected?: boolean
}

function Mark({ icon, filled }: { readonly icon: string; readonly filled: boolean }): ReactNode {
  const Icon = useIcon(icon)
  return (
    <span
      data-part="mark"
      className={cn(
        'flex shrink-0 items-center border-l pl-2',
        filled ? 'border-current/40' : 'border-border text-foreground-muted',
      )}
    >
      <Icon className="size-4" aria-hidden />
    </span>
  )
}

export function ChipPill({ face, mark, busy, stale, selected }: ChipPillProps): ReactNode {
  const Icon = useIcon(face.icon)
  const filled = face.alert !== undefined
  return (
    <span
      data-part="pill"
      className={cn(
        'flex h-9.5 max-w-61 min-w-0 items-center gap-2 rounded-full px-3 text-sm leading-4.5',
        face.alert ? FILLED[face.alert] : 'bg-surface',
        face.outline === true && 'border border-dashed border-border bg-transparent',
        stale === true && 'opacity-60',
        selected === true && 'ring-2 ring-primary',
      )}
    >
      {busy === true ? (
        <Loader2 className="size-4.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <Icon className={cn('size-4.5 shrink-0', !filled && GLYPH[face.tone])} aria-hidden />
      )}
      {face.name !== null && (
        <span
          data-part="name"
          className={cn('min-w-0 truncate', !filled && 'text-foreground-muted')}
        >
          {face.name}
        </span>
      )}
      <span
        data-part="value"
        className={cn('shrink-0 font-semibold tabular-nums', !filled && 'text-foreground')}
      >
        {face.value}
      </span>
      {mark !== undefined && <Mark icon={mark} filled={filled} />}
    </span>
  )
}
