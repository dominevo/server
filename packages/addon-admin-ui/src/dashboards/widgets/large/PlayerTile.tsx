/** A player as a picture of what it plays, with its transport and its volume under it. */
import { type DeviceTile, TILE_SECONDARY_UNIT, TILE_SECONDARY_VALUE_ACTION } from '@dominevo/types'
import { cn, MediaArtwork, mediaArtworkOf, Skeleton, ValueBar } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { withUnit } from '../tenths'
import { NotReadLink } from '../TileLink'
import { unitsOf } from '../tile-controls'
import type { LargeProps } from './BarControls'
import { isPress, type PressPart, secondaryOf, stepperOf } from './large-form'
import { isVolume, muteOf } from './player-parts'
import { PartPad, RemotePad } from './TilePads'
import { usePlaying } from './use-playing'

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

interface Pressed extends Pick<LargeProps, 'tile' | 'commands'> {
  readonly className?: string
}

const KEY = 'min-h-11 flex-none'

export const Mute = ({ tile, commands, className = KEY }: Pressed): ReactNode =>
  muteOf(tile).map((part, at) => (
    <PartPad key={at} part={part} tile={tile} commands={commands} quiet className={className} />
  ))

export interface TransportProps extends Pressed {
  /** All its buttons look the same: they fill a row between them. */
  readonly plain?: boolean
  /** Only the main one between the tracks, where there is no room for more. */
  readonly few?: boolean
}

/** The tracks are the pair around the main button; whatever else the player offers follows it. */
export function Transport(props: TransportProps): ReactNode {
  const { tile, commands, className = KEY, plain = false, few = false } = props
  const units = unitsOf(tile).filter((unit) => !isVolume(unit))
  const tracks = units.find(({ id }) => id === 'skip')?.parts.filter(isPress) ?? []
  const all = units.filter(({ id }) => id !== 'skip').flatMap(({ parts }) => parts.filter(isPress))
  const main = few ? all.slice(0, 1) : all
  const before = tracks.length > 1 ? tracks.slice(0, 1) : []
  const draw = (parts: readonly PressPart[], quiet: boolean): ReactNode =>
    parts.map((part, at) => (
      <PartPad
        key={at}
        part={part}
        tile={tile}
        commands={commands}
        quiet={quiet && !plain}
        className={className}
      />
    ))
  return (
    <>
      {draw(before, true)}
      {draw(main, false)}
      {draw(tracks.slice(before.length), true)}
    </>
  )
}

export function Volume({ tile, commands, className }: Pressed): ReactNode {
  const { t, i18n } = useTranslation()
  const level = stepperOf(tile, 'level')
  const label = t('dashboards.large.volume')
  if (!level) return null
  return (
    // Two mute buttons and the tracks still leave a bar a finger can set.
    <div className={cn('flex-1', className === undefined ? 'min-w-20' : 'min-w-0')}>
      <ValueBar
        {...(className !== undefined && { className })}
        ariaLabel={label}
        value={(secondaryOf(tile, 'level') ?? level).value}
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
  const { t } = useTranslation()
  const { on, read, status, playing } = usePlaying(tile)
  const [broken, setBroken] = useState<string | null>(null)
  const cover = playing?.artworkUrl ?? null
  const picture = cover !== null && cover !== broken ? cover : null
  const waits = on && read.status === 'pending'
  const title = playing?.title ?? name
  const under = [playing?.subtitle ?? null, title === name || nameHidden ? null : name]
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
        aria-busy={waits}
        className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-surface-hover"
      >
        {waits ? (
          <Skeleton className="h-full w-full rounded-none" />
        ) : status && picture !== null ? (
          <MediaArtwork
            kind={mediaArtworkOf(status)}
            on
            imageUrl={picture}
            className="h-full w-full rounded-none"
          />
        ) : (
          <div className="grid justify-items-center gap-1.5 text-xs text-foreground-muted">
            {icon}
            {on && read.status === 'denied' && <p>{t('dashboards.tile.unavailable')}</p>}
            {on && read.status === 'failed' && <NotReadLink onPress={read.retry} />}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2 p-3 pt-2.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-4.5 text-foreground">{title}</p>
            <div className="truncate text-xs leading-4 text-foreground-muted">
              {problem || under === '' ? line : under}
            </div>
          </div>
          {!controlsHidden && tile.remote === true && (
            <RemotePad commands={commands} quiet className={KEY} />
          )}
        </div>
        <div className="flex min-h-11 flex-wrap items-center gap-1.5">
          {!controlsHidden && (
            <>
              <Transport tile={tile} commands={commands} />
              <Mute tile={tile} commands={commands} />
              <Volume tile={tile} commands={commands} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
