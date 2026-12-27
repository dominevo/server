/** A player as a picture of what it plays, with its transport and its volume under it. */
import {
  deriveMediaPlayerView,
  type DeviceTile,
  MediaPlayerStatusSchema,
  TILE_SECONDARY_UNIT,
  TILE_SECONDARY_VALUE_ACTION,
} from '@dominevo/types'
import { cn, MediaArtwork, mediaArtworkOf, ValueBar } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { unitsOf } from '../tile-controls'
import { withUnit } from '../tenths'
import type { LargeProps } from './BarControls'
import { secondaryOf, stepperOf } from './large-form'
import { ActionPad, Pad } from './Pad'
import { useSlice } from './use-slice'
import { useIcon } from '../TileFrame'

export interface PlayerTileProps extends LargeProps {
  /** The icon of the device in its tone, where there is no picture. */
  readonly icon: ReactNode
  readonly name: string
  readonly nameHidden: boolean
  /** Its state, or why the last command did not run. */
  readonly line: ReactNode
  readonly problem: boolean
  /** The actions of a selected widget are in their place. */
  readonly controlsHidden: boolean
}

interface MuteProps extends Pick<LargeProps, 'tile' | 'commands'> {
  readonly on: boolean | null
}

/** Beside the bar: the hub sends it with the volume, as a switch or as a key. */
function Mute({ tile, commands, on }: MuteProps): ReactNode {
  const part = unitsOf(tile)
    .find(({ parts }) => parts.some(({ type }) => type === 'stepper'))
    ?.parts.find(({ type }) => type === 'action' || type === 'toggle')
  const action =
    part?.type === 'toggle'
      ? part.on
        ? part.turnOff
        : part.turnOn
      : part?.type === 'action'
        ? part
        : null
  const icon = useIcon(on === true ? 'volume-x' : 'volume-2')
  if (action === null) return null
  return (
    <Pad
      icon={icon}
      label={part?.type === 'toggle' ? part.turnOn.label.text : action.label.text}
      {...(part?.type === 'toggle' && part.on !== null && { pressed: part.on })}
      className={BARE}
      disabled={commands.blocked}
      onPress={() => void commands.ask({ command: action.command, label: action.label.text })}
    />
  )
}

/** What stands beside the main button is only its icon. */
const BARE = 'bg-transparent hover:bg-surface-hover'

function Transport({ tile, commands }: Pick<LargeProps, 'tile' | 'commands'>): ReactNode {
  const units = unitsOf(tile)
  // The stepper is the volume; the tracks are the pair around the main button.
  const [main] = units.filter(({ parts }) => parts.length === 1 && parts[0]?.type === 'action')
  const tracks = units.find((unit) => unit.id === 'skip')?.parts ?? []
  const [previous, next] = tracks.filter((part) => part.type === 'action')
  const pad = (part: (typeof tracks)[number] | undefined, className?: string): ReactNode =>
    part?.type === 'action' && (
      <ActionPad
        action={part}
        tile={tile}
        commands={commands}
        className={cn('min-h-11 flex-none', className)}
      />
    )
  return (
    <>
      {pad(previous, BARE)}
      {pad(main?.parts[0])}
      {pad(next, BARE)}
    </>
  )
}

function Volume({ tile, commands }: Pick<LargeProps, 'tile' | 'commands'>): ReactNode {
  const { t, i18n } = useTranslation()
  const level = secondaryOf(tile, 'level') ?? stepperOf(tile, 'level')
  const label = t('dashboards.large.volume')
  if (!level) return null
  return (
    <div className="min-w-0 flex-1">
      <ValueBar
        ariaLabel={label}
        value={level.value}
        min={0}
        max={100}
        step={1}
        valueText={(value) => withUnit(value, TILE_SECONDARY_UNIT, i18n.language)}
        handle
        fillClassName="bg-neutral-fill text-neutral-on"
        disabled={!commands.connected}
        onCommit={(value) =>
          commands.ask({
            command: { via: 'run', action: TILE_SECONDARY_VALUE_ACTION.level },
            label,
            value,
          })
        }
      />
    </div>
  )
}

const isPlayingNow = (tile: DeviceTile): boolean => tile.lit === true

export function PlayerTile(props: PlayerTileProps): ReactNode {
  const { tile, commands, icon, name, nameHidden, line, problem, controlsHidden } = props
  const status = useSlice(tile, 'media-player', MediaPlayerStatusSchema)
  const playing = status ? deriveMediaPlayerView(status, []).nowPlaying : null
  const [broken, setBroken] = useState<string | null>(null)
  const cover = playing?.artworkUrl ?? null
  const picture = cover !== null && cover !== broken ? cover : null
  const on = tile.state !== 'off'
  const title = (on ? playing?.title : null) ?? name
  const under = [
    on ? (playing?.subtitle ?? null) : null,
    title === name || nameHidden ? null : name,
  ]
    .filter((one) => one !== null)
    .join(' · ')
  return (
    <div
      data-look={isPlayingNow(tile) ? 'lit' : 'plain'}
      className="flex h-full flex-col bg-surface"
    >
      <div
        // The address of a cover may have expired: its place is then the icon of the player.
        onErrorCapture={() => setBroken(picture)}
        className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-surface-hover"
      >
        {on && status && picture !== null ? (
          <MediaArtwork
            kind={mediaArtworkOf(status)}
            on
            imageUrl={picture}
            className="h-full w-full rounded-none"
          />
        ) : (
          icon
        )}
      </div>
      <div className="flex flex-col gap-2 p-3 pt-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold leading-4.5 text-foreground">{title}</p>
          <div className="truncate text-xs leading-4 text-foreground-muted">
            {problem || under === '' ? line : under}
          </div>
        </div>
        <div className="flex min-h-11 items-center gap-1.5">
          {!controlsHidden && (
            <>
              <Transport tile={tile} commands={commands} />
              <Mute tile={tile} commands={commands} on={status?.isMuted ?? null} />
              <Volume tile={tile} commands={commands} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
