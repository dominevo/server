/**
 * A player in the remote style, by the room it has: the plain tile; with its power beside it; with
 * volume and power; two rockers under its name; or the arrows with everything else. A press on what
 * is not a key opens the whole remote, and a key that is not there leaves no hole.
 */
import { Button, cn } from '@dominevo/ui-library'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Gamepad2,
  House,
  type LucideIcon,
  Minus,
  Plus,
  Power,
} from 'lucide-react'
import { type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import { drawnDevice } from '../../model/containers'
import type { KeyHandlers } from '../../data/use-key-holds'
import {
  type ArrowRole,
  drawsKeys,
  KEY_WORDS,
  type KeyRests,
  liveKeys,
  maybeOff,
  type QuickKeySet,
  quickFormOf,
  quickKeySet,
  type Rocker,
  rests,
  restsOf,
} from '../../model/quick-keys'
import { ControlsHidden } from '../TileCard'
import { useProblem } from '../use-tile-commands'
import type { ControlProps } from './control-props'
import { Block, Header } from './parts'
import { useRemoteKeys, useRemoteRoles } from './use-remote-keys'

export interface RemoteFormProps extends ControlProps {
  /** What is drawn where the size or the device has no key. */
  readonly fallback: ReactNode
}

interface Pressing {
  readonly keys: KeyHandlers
  /** The keys that may not be pressed now. */
  readonly rests: KeyRests
  /** What a key does and to what, for a screen reader. */
  readonly label: (role: string) => string
}

const isWorded = (role: string): role is keyof typeof KEY_WORDS => role in KEY_WORDS

interface KeyProps {
  readonly role: string
  readonly pressing: Pressing
  readonly icon?: LucideIcon
  readonly word?: string
  /** The box drawn behind one that stands alone. */
  readonly face?: 'round' | 'square'
  /** It takes the room it is given, as an end of a rocker. */
  readonly grow?: boolean
  readonly className?: string
}

const KEY =
  'flex min-h-11 min-w-11 touch-manipulation select-none items-center justify-center rounded-xl text-foreground transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-default disabled:opacity-60'

/** One key: 44 points to press around what is drawn. It never opens anything. */
function Key({ role, pressing, icon: Icon, word, face, grow, className }: KeyProps): ReactNode {
  const { keys, label } = pressing
  const lift = (): void => keys.up(role)
  return (
    <Button
      type="button"
      variant="unstyled"
      data-remote-key={role}
      aria-label={label(role)}
      disabled={rests(pressing.rests, role)}
      onPointerDown={({ button, pointerId, currentTarget }) => {
        // A finger is tied to the key it touched first: let go of, it can slide off and end a hold.
        if (currentTarget.hasPointerCapture?.(pointerId)) {
          currentTarget.releasePointerCapture(pointerId)
        }
        if (button === 0) keys.down(role)
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onPointerLeave={lift}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => keys.tap(role)}
      className={cn(KEY, grow === true && 'w-full flex-1', className)}
    >
      <span
        className={cn(
          'flex items-center justify-center',
          face && 'size-10 bg-surface-hover',
          face === 'round' && 'rounded-full',
          face === 'square' && 'rounded-xl',
        )}
      >
        {Icon ? (
          <Icon className="size-5" aria-hidden />
        ) : (
          <span className="text-sm font-bold">{word}</span>
        )}
      </span>
    </Button>
  )
}

interface LineProps {
  readonly set: QuickKeySet
  readonly pressing: Pressing
  readonly wide: boolean
}

/** The keys of one line: volume down, volume up, power. */
function Line({ set, pressing, wide }: LineProps): ReactNode {
  const { volume, power } = set
  const face = wide ? 'square' : 'round'
  return (
    <div className="flex shrink-0 gap-1">
      {volume.down !== undefined && (
        <Key role={volume.down} pressing={pressing} icon={Minus} face={face} />
      )}
      {volume.up !== undefined && (
        <Key role={volume.up} pressing={pressing} icon={Plus} face={face} />
      )}
      {power !== undefined && <Key role={power} pressing={pressing} icon={Power} face={face} />}
    </div>
  )
}

const ENDS = {
  volume: { up: Plus, down: Minus },
  channel: { up: ChevronUp, down: ChevronDown },
} as const

interface RockerKeyProps {
  readonly rocker: Rocker
  readonly of: 'volume' | 'channel'
  readonly pressing: Pressing
  /** As narrow as one key, beside the arrows. */
  readonly narrow?: boolean
}

/**
 * Up, the word, down: one column, no taller than its ends are one thumb apart, however tall its tile.
 */
function RockerKey({ rocker, of, pressing, narrow = false }: RockerKeyProps): ReactNode {
  const { t } = useTranslation()
  const { up, down } = rocker
  if (up === undefined && down === undefined) return null
  return (
    <div
      data-rocker={of}
      className={cn(
        'flex h-full max-h-37 flex-col items-center justify-between rounded-xl bg-surface-hover',
        narrow ? 'w-11 flex-none' : 'min-w-0 flex-1',
      )}
    >
      {up !== undefined && <Key role={up} pressing={pressing} icon={ENDS[of].up} grow />}
      <span className="text-xs font-bold text-foreground-muted">
        {t(`dashboards.remoteKeys.${of}`)}
      </span>
      {down !== undefined && <Key role={down} pressing={pressing} icon={ENDS[of].down} grow />}
    </div>
  )
}

const PLACE: Readonly<
  Record<Exclude<ArrowRole, 'ok'>, { readonly at: string; readonly icon: LucideIcon }>
> = {
  up: { at: 'left-1/2 top-0 -translate-x-1/2', icon: ChevronUp },
  down: { at: 'bottom-0 left-1/2 -translate-x-1/2', icon: ChevronDown },
  left: { at: 'left-0 top-1/2 -translate-y-1/2', icon: ChevronLeft },
  right: { at: 'right-0 top-1/2 -translate-y-1/2', icon: ChevronRight },
}

interface DiscProps {
  readonly arrows: readonly ArrowRole[]
  readonly pressing: Pressing
  readonly okWord: string
}

/** The arrows around OK, each at its own side of a disc. */
function Disc({ arrows, pressing, okWord }: DiscProps): ReactNode {
  return (
    <div className="relative aspect-square h-full max-h-36 shrink-0 rounded-full bg-surface-hover">
      {arrows.map((role) =>
        role === 'ok' ? (
          <Key
            key={role}
            role={role}
            pressing={pressing}
            word={okWord}
            className="absolute left-1/2 top-1/2 size-13 -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface"
          />
        ) : (
          <Key
            key={role}
            role={role}
            pressing={pressing}
            icon={PLACE[role].icon}
            className={cn('absolute rounded-full', PLACE[role].at)}
          />
        ),
      )}
    </div>
  )
}

/** A key of the column beside the arrows: no taller than a finger needs, however tall the tile. */
const FLAT = 'max-h-14 bg-surface-hover'

interface PadProps {
  readonly control: RemoteFormProps
  readonly set: QuickKeySet
  readonly pressing: Pressing
  readonly problem: string | null
}

/** The arrows, a column with the whole remote, power and home, and the two rockers. */
function Pad({ control, set, pressing, problem }: PadProps): ReactNode {
  const { t } = useTranslation()
  const hidden = useContext(ControlsHidden)
  const { look, name, commands } = control
  const { arrows, power, home, volume, channel } = set
  const hasDisc = arrows.length > 0
  return (
    <div data-look={look} className="relative flex h-full items-center gap-3 bg-surface p-3">
      <p className="sr-only">{name}</p>
      {hidden ? null : (
        <>
          {hasDisc && (
            <Disc arrows={arrows} pressing={pressing} okWord={t('dashboards.remoteKeys.ok')} />
          )}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 self-stretch">
            <Button
              type="button"
              variant="unstyled"
              aria-label={`${name}: ${t('dashboards.tile.remote')}`}
              onClick={commands.openDevice}
              className={cn(KEY, FLAT, 'w-full flex-1')}
            >
              <Gamepad2 className="size-5" aria-hidden />
            </Button>
            {power !== undefined && (
              <Key role={power} pressing={pressing} icon={Power} grow className={FLAT} />
            )}
            {home !== undefined && (
              <Key role={home} pressing={pressing} icon={House} grow className={FLAT} />
            )}
          </div>
          <RockerKey rocker={volume} of="volume" pressing={pressing} narrow={hasDisc} />
          <RockerKey rocker={channel} of="channel" pressing={pressing} narrow={hasDisc} />
        </>
      )}
      {problem !== null && (
        <p
          role="status"
          className="absolute inset-x-3 bottom-0.5 truncate text-center text-xs font-semibold text-danger"
        >
          {problem}
        </p>
      )}
    </div>
  )
}

export function RemoteForm(control: RemoteFormProps): ReactNode {
  const { deviceId, tile, size, look, name, commands, fallback } = control
  const { t } = useTranslation()
  const hidden = useContext(ControlsHidden)
  const form = quickFormOf(size)
  const device = drawnDevice(tile, deviceId)
  const roles = useRemoteRoles(form === 'none' ? undefined : device)
  const { text: unsent, tell } = useProblem()
  const { stale } = usePageTilesContext()
  const set = quickKeySet(form, roles ?? new Set(), maybeOff(tile.state))
  const live = commands.connected ? liveKeys({ state: tile.state, stale }, set) : 'none'
  const resting = restsOf(live, set)
  const keys = useRemoteKeys(device, resting, tell)
  // A player that is away with no power to press is drawn as any device that is away.
  if (!drawsKeys(set) || (tile.state === 'offline' && live === 'none')) return fallback
  const pressing: Pressing = {
    keys,
    rests: resting,
    label: (role) =>
      `${name}: ${isWorded(role) ? t(`dashboards.remoteKeys.${KEY_WORDS[role]}`) : role}`,
  }
  const problem = control.problem ?? unsent
  const shown = { ...control, problem }
  if (form === 'pad')
    return <Pad control={control} set={set} pressing={pressing} problem={problem} />
  if (form === 'rockers') {
    return (
      <Block control={shown} look={look}>
        <div className="flex min-h-0 flex-1 items-center gap-3">
          <RockerKey rocker={set.volume} of="volume" pressing={pressing} />
          <RockerKey rocker={set.channel} of="channel" pressing={pressing} />
        </div>
      </Block>
    )
  }
  return (
    <div data-look={look} className="flex h-full items-center gap-2 bg-surface p-3">
      <div className="min-w-0 flex-1">
        <Header control={shown} />
      </div>
      {hidden ? null : <Line set={set} pressing={pressing} wide={size.w >= 4} />}
    </div>
  )
}
