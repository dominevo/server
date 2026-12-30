/** Everything a tile can be pressed for, on pads: a larger tile never loses a command of the plain one. */
import type { DeviceTile } from '@dominevo/types'
import { cn } from '@dominevo/ui-library'
import { Gamepad2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type PressPart, pressesOf } from '../../model/large-form'
import { useIcon } from '../TileFrame'
import type { TileCommands } from '../use-tile-commands'
import { ActionPad, type ActionPadProps, askAction, Pad } from './Pad'

type Look = Pick<ActionPadProps, 'words' | 'quiet' | 'className'>

interface PartPadProps extends Look {
  readonly part: PressPart
  readonly tile: DeviceTile
  readonly commands: TileCommands
}

/** A switch nobody knows the state of offers both directions; a known one offers the other. */
export function PartPad({ part, ...rest }: PartPadProps): ReactNode {
  // The icon says how it is now: that of the command that brought it there.
  const now = part.type === 'action' ? part : part.on === true ? part.turnOn : part.turnOff
  const icon = useIcon(now.icon)
  if (part.type === 'action') return <ActionPad action={part} {...rest} />
  if (part.on === null) {
    return (
      <>
        <ActionPad action={part.turnOn} {...rest} />
        <ActionPad action={part.turnOff} {...rest} />
      </>
    )
  }
  const { tile, commands, words, quiet, className } = rest
  const next = part.on ? part.turnOff : part.turnOn
  return (
    <Pad
      icon={icon}
      label={part.turnOn.label.text}
      words={words}
      quiet={quiet}
      pressed={part.on}
      fill={part.on ? 'bg-neutral-fill text-neutral-on' : undefined}
      className={cn('min-h-0 flex-1', className)}
      disabled={commands.blocked}
      onPress={() => askAction(commands, tile, next)}
    />
  )
}

interface RemotePadProps extends Look {
  readonly commands: TileCommands
}

/** The keys of a remote are in the detail of the device. */
export function RemotePad({ commands, words, quiet, className }: RemotePadProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Pad
      icon={Gamepad2}
      label={t('dashboards.tile.remote')}
      words={words}
      quiet={quiet}
      className={cn('min-h-0 flex-1', className)}
      onPress={commands.openDevice}
    />
  )
}

/** How many pads `TilePads` draws. */
export const padCount = (tile: DeviceTile): number =>
  pressesOf(tile).reduce(
    (sum, part) => sum + (part.type === 'toggle' && part.on === null ? 2 : 1),
    tile.remote === true ? 1 : 0,
  )

export interface TilePadsProps extends Look {
  readonly tile: DeviceTile
  readonly commands: TileCommands
}

export function TilePads({ tile, commands, ...look }: TilePadsProps): ReactNode {
  return (
    <>
      {pressesOf(tile).map((part, at) => (
        <PartPad key={at} part={part} tile={tile} commands={commands} {...look} />
      ))}
      {tile.remote === true && <RemotePad commands={commands} {...look} />}
    </>
  )
}
