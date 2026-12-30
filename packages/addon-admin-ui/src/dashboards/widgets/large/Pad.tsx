/** What the large controls are made of: a button that fills its place, and the hub's own actions in it. */
import type { DeviceTile, TileRowAction } from '@dominevo/types'
import { Button, cn } from '@dominevo/ui-library'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { runsPrimary } from '../../model/tile-controls'
import { TONE_FILL, useIcon } from '../TileFrame'
import type { TileCommands } from '../use-tile-commands'

const PLAIN = 'bg-surface-hover text-foreground hover:bg-border'
/** Only an icon, beside a button that has a place of its own. */
const QUIET = 'bg-transparent text-foreground hover:bg-surface-hover'

/** The look of what a finger presses here; at least 44 px each way. */
export const PAD =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl transition-colors cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/** The colour of what is on; what is not lit has none. */
export const litFill = (tile: DeviceTile): string | undefined =>
  tile.lit === true && tile.tone !== 'muted' ? TONE_FILL[tile.tone] : undefined

export interface PadProps {
  readonly icon: LucideIcon
  readonly label: string
  /** Beside the icon, under it, or only read out. */
  readonly words?: 'beside' | 'under' | undefined
  /** The background and text of its state. */
  readonly fill?: string | undefined
  /** Without a background while it has no state to show. */
  readonly quiet?: boolean | undefined
  readonly className?: string
  readonly disabled?: boolean
  readonly pressed?: boolean
  readonly onPress: () => void
}

export function Pad(props: PadProps): ReactNode {
  const { icon: Icon, label, words, fill, quiet, className, disabled, pressed, onPress } = props
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={label}
      aria-pressed={pressed}
      title={words === undefined ? label : undefined}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        PAD,
        // The state it is in cannot be asked for, and is not faded for it.
        pressed !== true && 'disabled:opacity-50',
        words === 'beside' && 'gap-2 px-3 text-sm font-semibold',
        words === 'under' && 'flex-col gap-1 px-1 text-xs',
        fill ?? (quiet === true ? QUIET : PLAIN),
        className,
      )}
    >
      <Icon className="size-4.5 shrink-0" aria-hidden />
      {words !== undefined && <span className="max-w-full truncate">{label}</span>}
    </Button>
  )
}

export interface ActionPadProps {
  readonly action: TileRowAction
  readonly tile: DeviceTile
  readonly commands: TileCommands
  readonly words?: PadProps['words']
  readonly quiet?: boolean | undefined
  readonly className?: string | undefined
}

/** What the main action of the tile asks is asked wherever the same action is pressed. */
export const askAction = (commands: TileCommands, tile: DeviceTile, action: TileRowAction): void =>
  void commands.ask({
    command: action.command,
    label: action.label.text,
    confirm: action.confirm ?? (runsPrimary(action, tile) ? tile.primary?.confirm : null) ?? null,
    needsInput: action.needsInput,
  })

/** The colour is on what turns the device off or stops it; a guarded one is never dressed as done. */
export function ActionPad(props: ActionPadProps): ReactNode {
  const { action, tile, commands, words, quiet, className } = props
  const icon = useIcon(action.icon)
  return (
    <Pad
      icon={icon}
      label={action.label.text}
      words={words}
      quiet={quiet}
      fill={!tile.guarded && runsPrimary(action, tile) ? litFill(tile) : undefined}
      className={cn('min-h-0 flex-1', className)}
      disabled={commands.blocked}
      onPress={() => askAction(commands, tile, action)}
    />
  )
}
