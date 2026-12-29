import { useUiText } from '../../contexts/ui-text'
import { unknownStateLabel } from '../device-card/shell/unknown-state'
import { useControlState } from './use-unknown-state'
import type { ReactNode } from 'react'
import { Lock, LockOpen, DoorOpen } from 'lucide-react'
import { useDeviceCapability } from '../../hooks/use-device-capability'
import { cn } from '../../lib/cn'
import { useGuardedQuestion } from '../hero-model/use-guarded-question'
import { Button } from '../../primitives/button'
import type { LockControlStatus } from '@dominevo/types'
import { DeviceFeature } from '@dominevo/types'
import type { ControlPanelProps } from './types'

type LockControlCap = {
  lock: (i: Record<string, never>) => Promise<void>
  unlock: (i: Record<string, never>) => Promise<void>
  open: (i: Record<string, never>) => Promise<void>
}

/** The row of a lock: every command, locking included, asks first (`useGuardedQuestion`). */
export function LockPanel({
  trpc,
  deviceId,
  name,
  layout,
  features,
}: ControlPanelProps): ReactNode {
  const t = useUiText()
  const {
    cap,
    slice,
    available: sliceAvailable,
    online,
  } = useDeviceCapability<LockControlCap, LockControlStatus>({
    trpc,
    deviceId,
    cap: (d) => d.lockControl as LockControlCap | undefined,
    slice: (d) => d.state.lockControl,
  })
  const display = slice
  const question = useGuardedQuestion(name)

  const available = (slice === undefined ? online : sliceAvailable) && question.canAsk
  const stateKind = useControlState(deviceId, cap !== undefined, display !== undefined)
  if (stateKind === 'loading') return null
  const state = display?.state ?? null
  const locked = state === 'locked' || state === 'locking'
  const busy = !available || state === 'jammed'
  // The hub refuses lock() while the door is open; the toggle then offers Lock, so it is disabled.
  const doorBlocksLock = state === 'door-open'
  const toggleDisabled = busy || doorBlocksLock
  const supportsOpen = features?.includes(DeviceFeature.LockOpen) === true

  const lockWord = t('uiLibrary.lockPanel.lock', 'Lock')
  const unlockWord = t('uiLibrary.lockPanel.unlock', 'Unlock')
  const openWord = t('uiLibrary.lockPanel.openDoor', 'Open door')

  // The question stays open, and nothing else can be pressed, until the command it was for ends.
  const askLock = (): void => void question.ask(lockWord, async () => cap?.lock({}))
  const askUnlock = (): void => void question.ask(unlockWord, async () => cap?.unlock({}))
  const askOpen = (): void => void question.ask(openWord, async () => cap?.open({}))

  const label = locked ? unlockWord : lockWord

  return (
    <div className={cn('inline-flex items-center', layout === 'full' ? 'gap-2' : 'gap-1')}>
      {state === null ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={lockWord}
            title={`${unknownStateLabel(t)}: ${lockWord}`}
            data-testid="lock-panel-lock"
            disabled={!available}
            onClick={(e) => {
              e.stopPropagation()
              askLock()
            }}
            className={cn(
              'text-foreground-muted',
              layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5 p-0',
            )}
          >
            <Lock className="h-3.5 w-3.5" />
            {layout === 'full' && <span>{lockWord}</span>}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={unlockWord}
            title={`${unknownStateLabel(t)}: ${unlockWord}`}
            data-testid="lock-panel-unlock"
            disabled={!available}
            onClick={(e) => {
              e.stopPropagation()
              askUnlock()
            }}
            className={cn(
              'text-foreground-muted',
              layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5 p-0',
            )}
          >
            <LockOpen className="h-3.5 w-3.5" />
            {layout === 'full' && <span>{unlockWord}</span>}
          </Button>
        </>
      ) : (
        <button
          type="button"
          aria-label={label}
          title={
            state === 'jammed'
              ? t('uiLibrary.lockPanel.jammed', 'Jammed')
              : doorBlocksLock
                ? t('uiLibrary.lockPanel.closeDoorFirst', 'Close the door first')
                : label
          }
          disabled={toggleDisabled}
          onClick={(e) => {
            e.stopPropagation()
            if (locked) askUnlock()
            else askLock()
          }}
          className={cn(
            'inline-flex items-center justify-center rounded transition-colors',
            layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5',
            locked ? 'text-success' : 'text-warning',
            toggleDisabled && 'opacity-40 cursor-not-allowed',
            'hover:bg-surface-hover',
          )}
        >
          {locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
          {layout === 'full' && <span>{state}</span>}
        </button>
      )}
      {supportsOpen && (
        <button
          type="button"
          aria-label={openWord}
          title={openWord}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            askOpen()
          }}
          className={cn(
            'inline-flex items-center justify-center rounded transition-colors',
            layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5',
            'text-foreground-muted',
            busy && 'opacity-40 cursor-not-allowed',
            'hover:bg-surface-hover',
          )}
        >
          <DoorOpen className="h-3.5 w-3.5" />
          {layout === 'full' && <span>{t('uiLibrary.lockPanel.open', 'Open')}</span>}
        </button>
      )}
    </div>
  )
}
