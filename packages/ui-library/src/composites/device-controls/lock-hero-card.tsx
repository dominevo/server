import type { ReactNode } from 'react'
import { Lock, LockOpen, DoorOpen } from 'lucide-react'
import { useDeviceCapability } from '../../hooks/use-device-capability'
import { useUiText } from '../../contexts/ui-text'
import { unknownStateLabel } from '../device-card/shell/unknown-state'
import { useControlState } from './use-unknown-state'
import { useGuardedQuestion } from '../hero-model/use-guarded-question'
import { cn } from '../../lib/cn'
import type { LockControlStatus, LockState } from '@dominevo/types'
import { DeviceFeature } from '@dominevo/types'
import type { DeviceControlProps } from './control-registry'
import { SlideToggle } from './atoms'
import { useLockDoorSensor, type LockDoorSensor } from '../../hooks/use-lock-door-sensor'

// ── Cap type ──────────────────────────────────────────────────────────────────

type LockControlCap = {
  lock: (i: Record<string, never>) => Promise<void>
  unlock: (i: Record<string, never>) => Promise<void>
  open: (i: Record<string, never>) => Promise<void>
}

// ── State helpers ─────────────────────────────────────────────────────────────

/**
 * `locked` and `locking` are both "closed" — the slide targets "Unlock".
 * `unlocked` and `unlocking` are both "open" — the slide targets "Lock".
 * `jammed` keeps the last logical locked/closed position visually but
 * disables all interactions.
 */
function isLockedState(state: LockControlStatus['state']): boolean {
  return state === 'locked' || state === 'locking'
}

function isJammedState(state: LockControlStatus['state']): boolean {
  return state === 'jammed'
}

// ── Lock glyph ────────────────────────────────────────────────────────────────

/**
 * Per-state visual config for the padlock glyph.
 * `colorClass` is the Tailwind treatment applied to the circle wrapper.
 * `icon` determines which padlock variant to render.
 *
 * Exhaustive over `LockState` — adding a new state member without updating
 * this table is a compile error.
 */
type GlyphConfig = {
  readonly colorClass: string
  readonly icon: 'locked' | 'open'
}

const LOCK_STATE_GLYPH = {
  locked: {
    colorClass: 'border-success/30 bg-success/10 text-success',
    icon: 'locked',
  },
  locking: {
    colorClass: 'border-success/30 bg-success/10 text-success',
    icon: 'locked',
  },
  unlocked: {
    colorClass: 'border-warning/30 bg-warning/10 text-warning',
    icon: 'open',
  },
  unlocking: {
    colorClass: 'border-warning/30 bg-warning/10 text-warning',
    icon: 'open',
  },
  jammed: {
    colorClass: 'border-danger/30 bg-danger/10 text-danger',
    icon: 'locked',
  },
  'door-open': {
    colorClass: 'border-warning/30 bg-warning/10 text-warning',
    icon: 'open',
  },
} satisfies Record<LockState, GlyphConfig>

interface LockGlyphProps {
  readonly state: LockControlStatus['state']
}

/**
 * The padlock icon that reflects current lock state:
 *  - locked / locking   → closed padlock, success color (green)
 *  - unlocked/unlocking → open padlock, warning color (amber)
 *  - jammed             → closed padlock, danger color (red) — distinct treatment
 *
 * `data-testid="lock-glyph"` and `data-state={state}` for test assertions.
 */
function LockGlyph({ state }: LockGlyphProps): ReactNode {
  const config = LOCK_STATE_GLYPH[state]

  return (
    <div
      data-testid="lock-glyph"
      data-state={state}
      className={cn(
        'flex h-16 w-16 items-center justify-center rounded-full border-2',
        config.colorClass,
      )}
    >
      {config.icon === 'locked' ? (
        <Lock className="h-8 w-8" aria-hidden="true" />
      ) : (
        <LockOpen className="h-8 w-8" aria-hidden="true" />
      )}
    </div>
  )
}

// ── State label ───────────────────────────────────────────────────────────────

interface StateLabelProps {
  readonly state: LockControlStatus['state']
}

function StateLabel({ state }: StateLabelProps): ReactNode {
  const jammed = isJammedState(state)
  return (
    <span
      className={cn(
        'text-sm font-medium capitalize',
        jammed ? 'text-danger' : 'text-foreground-muted',
      )}
    >
      {state}
    </span>
  )
}

// ── Door row ──────────────────────────────────────────────────────────────────

interface DoorRowProps {
  readonly door: LockDoorSensor
}

/** The linked door contact's own reading and name; rendered only when one is linked. */
function DoorRow({ door }: DoorRowProps): ReactNode {
  const t = useUiText()
  const label =
    door.reading === 'open'
      ? t('uiLibrary.lockHeroCard.doorOpen', 'Door open')
      : door.reading === 'closed'
        ? t('uiLibrary.lockHeroCard.doorClosed', 'Door closed')
        : t('uiLibrary.lockHeroCard.doorUnknown', 'Door state unknown')
  return (
    <div
      data-testid="lock-door-row"
      data-reading={door.reading}
      className="flex items-center justify-center gap-1.5 text-sm text-foreground-muted"
    >
      <DoorOpen
        className={cn('h-4 w-4 shrink-0', door.reading === 'open' && 'text-warning')}
        aria-hidden="true"
      />
      <span className={cn('font-medium', door.reading === 'open' && 'text-warning')}>{label}</span>
      <span className="min-w-0 truncate text-foreground-subtle">{door.name}</span>
    </div>
  )
}

// ── Open (unlatch) button ─────────────────────────────────────────────────────

interface OpenButtonProps {
  readonly busy: boolean
  readonly onOpen: () => void
}

function OpenButton({ busy, onOpen }: OpenButtonProps): ReactNode {
  const t = useUiText()
  return (
    <button
      type="button"
      aria-label={t('uiLibrary.lockHeroCard.openUnlatch', 'Open (unlatch)')}
      title={t('uiLibrary.lockHeroCard.openUnlatch', 'Open (unlatch)')}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium',
        'text-foreground-muted hover:bg-surface-hover transition-colors',
        busy && 'opacity-40 cursor-not-allowed',
      )}
    >
      <DoorOpen className="h-3.5 w-3.5" aria-hidden="true" />
      {t('uiLibrary.lockHeroCard.open', 'Open')}
    </button>
  )
}

// ── LockHeroCard ──────────────────────────────────────────────────────────────

interface UnknownLockHeroProps {
  readonly cap: LockControlCap
  readonly name: string | undefined
  readonly available: boolean
  readonly features: DeviceControlProps['features']
}

/**
 * The lock is bound but reports no state: a faded padlock with a question mark,
 * the state word, and Lock and Unlock as two separate slides — never one slide
 * whose direction is guessed. Open stays when the device implements it.
 */
function UnknownLockHero({ cap, name, available, features }: UnknownLockHeroProps): ReactNode {
  const { canAsk, ask } = useGuardedQuestion(name)
  const t = useUiText()
  const busy = !available || !canAsk
  const supportsOpen = features?.includes(DeviceFeature.LockOpen) === true
  return (
    <div
      data-testid="lock-hero-unknown"
      className="flex flex-col items-stretch gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-col items-center gap-2">
        <div
          data-testid="lock-glyph"
          data-state="unknown"
          className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-border text-foreground-subtle opacity-45"
        >
          <span className="text-3xl font-semibold" aria-hidden="true">
            ?
          </span>
        </div>
        <span className="text-sm font-medium text-foreground-muted">{unknownStateLabel(t)}</span>
      </div>
      <div className={cn(busy && 'pointer-events-none opacity-40')}>
        <SlideToggle
          neutral
          on={false}
          targetLabel={t('uiLibrary.lockPanel.lock', 'Lock')}
          onConfirm={() => void ask(t('uiLibrary.lockPanel.lock', 'Lock'), () => cap.lock({}))}
        />
      </div>
      <div className={cn(busy && 'pointer-events-none opacity-40')}>
        <SlideToggle
          neutral
          on
          targetLabel={t('uiLibrary.lockPanel.unlock', 'Unlock')}
          onConfirm={() =>
            void ask(t('uiLibrary.lockPanel.unlock', 'Unlock'), () => cap.unlock({}))
          }
        />
      </div>
      {supportsOpen && (
        <div className="flex justify-center">
          <OpenButton
            busy={busy}
            onOpen={() =>
              void ask(t('uiLibrary.lockPanel.openDoor', 'Open door'), () => cap.open({}))
            }
          />
        </div>
      )}
    </div>
  )
}

/**
 * LockHeroCard — padlock hero for lock devices.
 *
 * Renders:
 *  - Padlock glyph: state-colored (locked=green, unlocked=amber, jammed=red)
 *  - SlideToggle (safety gesture): thumb must be dragged past threshold to
 *    ask for lock/unlock — a plain tap never does (Spec §3). What it asks for, and Open,
 *    run only after the shared question (`useGuardedQuestion`).
 *  - Open (unlatch) button: rendered ONLY when device.features includes
 *    DeviceFeature.LockOpen ('lock-open'). Absent otherwise.
 *
 * Cap-gated: returns null when the device has no lockControl cap.
 */
export function LockHeroCard({ trpc, deviceId, name, features }: DeviceControlProps): ReactNode {
  const { cap, slice, available, online } = useDeviceCapability<LockControlCap, LockControlStatus>({
    trpc,
    deviceId,
    cap: (d) => d.lockControl as LockControlCap | undefined,
    slice: (d) => d.state.lockControl,
  })

  const display = slice
  const question = useGuardedQuestion(name)
  const door = useLockDoorSensor(trpc, deviceId)
  const t = useUiText()

  const stateKind = useControlState(deviceId, cap !== undefined, display !== undefined)

  // Cap-gate: if the cap is not registered on this device, render nothing.
  if (cap === undefined) return null
  if (stateKind === 'loading') return null
  if (display === undefined) {
    return <UnknownLockHero cap={cap} name={name} available={online} features={features} />
  }
  // A slice with no lock state (a helper lock group has none) has nothing to draw.
  if (!(display.state in LOCK_STATE_GLYPH)) return null

  const locked = isLockedState(display.state)
  const jammed = isJammedState(display.state)
  // Busy during jammed (motor failure) or when not available (no connection/cap offline)
  const busy = jammed || !available || !question.canAsk

  const supportsOpen = features?.includes(DeviceFeature.LockOpen) === true

  // The hub refuses lock() while the door is open; say so instead of offering it.
  const doorBlocksLock = display.state === 'door-open'

  // The slide says what the gesture asks for (the target state).
  const slideTargetLabel = locked
    ? t('uiLibrary.lockPanel.unlock', 'Unlock')
    : t('uiLibrary.lockPanel.lock', 'Lock')

  const handleToggle = (): void => {
    if (busy || doorBlocksLock) return
    if (locked) void question.ask(slideTargetLabel, () => cap.unlock({}))
    else void question.ask(slideTargetLabel, () => cap.lock({}))
  }

  const handleOpen = (): void => {
    if (busy) return
    void question.ask(t('uiLibrary.lockPanel.openDoor', 'Open door'), () => cap.open({}))
  }

  return (
    <div className="flex flex-col items-stretch gap-4 rounded-lg border border-border bg-surface p-4">
      {/* ── Header: padlock glyph + state label ────────────────────────────── */}
      <div className="flex flex-col items-center gap-2">
        <LockGlyph state={display.state} />
        <StateLabel state={display.state} />
        {door !== null && <DoorRow door={door} />}
      </div>

      {/* ── Safety slide: lock ↔ unlock ─────────────────────────────────────── */}
      <div
        className={cn((busy || doorBlocksLock) && 'pointer-events-none opacity-40')}
        aria-disabled={doorBlocksLock || undefined}
      >
        <SlideToggle on={locked} targetLabel={slideTargetLabel} onConfirm={handleToggle} />
      </div>
      {doorBlocksLock && (
        <p data-testid="lock-door-reason" className="text-center text-xs text-foreground-muted">
          {t('uiLibrary.lockHeroCard.closeDoorFirst', 'Close the door first')}
        </p>
      )}

      {/* ── Open (unlatch) button: gated on DeviceFeature.LockOpen ──────────── */}
      {supportsOpen && (
        <div className="flex justify-center">
          <OpenButton busy={busy} onOpen={handleOpen} />
        </div>
      )}
    </div>
  )
}
