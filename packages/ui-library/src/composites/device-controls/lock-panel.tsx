import { useUiText } from '../../contexts/ui-text'
import { unknownStateLabel } from '../device-card/shell/unknown-state'
import { useDeviceCommand } from '../../hooks/use-device-command'
import { useControlState, useKeyedCommand } from './use-unknown-state'
import { useState, type MouseEvent, type ReactNode } from 'react'
import { Lock, LockOpen, DoorOpen, Loader2 } from 'lucide-react'
import { useDeviceCapability } from '../../hooks/use-device-capability'
import { cn } from '../../lib/cn'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import { Button } from '../../primitives/button'
import type { LockControlStatus } from '@dominevo/types'
import { DeviceFeature } from '@dominevo/types'
import type { ControlPanelProps } from './types'

type LockControlCap = {
  lock: (i: Record<string, never>) => Promise<void>
  unlock: (i: Record<string, never>) => Promise<void>
  open: (i: Record<string, never>) => Promise<void>
}

/**
 * Which security-sensitive action the compact (table inline) confirm modal is
 * gating. `null` means no modal is open. `lock` (secure) is never gated and so
 * never appears here.
 */
type PendingAction = 'unlock' | 'open' | null

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function LockPanel({ trpc, deviceId, layout, features }: ControlPanelProps): ReactNode {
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
  const runCommand = useDeviceCommand()
  const keyed = useKeyedCommand()
  const [pending, setPending] = useState<PendingAction>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const available = slice === undefined ? online : sliceAvailable
  const stateKind = useControlState(deviceId, cap !== undefined, display !== undefined)
  if (stateKind === 'loading') return null
  const state = display?.state ?? null
  const locked = state === 'locked' || state === 'locking'
  const busy = !available || state === 'jammed'
  // The hub refuses lock() while the door is open; the toggle then offers Lock, so it is disabled.
  const doorBlocksLock = state === 'door-open'
  const toggleDisabled = busy || doorBlocksLock
  const supportsOpen = features?.includes(DeviceFeature.LockOpen) === true
  // The compact (row/table) inline control requires explicit confirmation for
  // security-sensitive actions; the full (detail) layout fires immediately.
  const requiresConfirm = layout === 'compact'

  // With no state, a repeat of the command in flight is dropped (the opposite one is not);
  // with a state the control sends exactly what it always did.
  const dispatch = (key: string, command: () => PromiseLike<unknown> | undefined): void => {
    if (state === null) keyed.send(key, command)
    else runCommand(command)
  }

  const doLock = (): void => {
    dispatch('lock', () => cap?.lock({}))
  }

  const doUnlock = (): void => {
    dispatch('unlock', () => cap?.unlock({}))
  }

  const doOpen = (): void => {
    dispatch('open', () => cap?.open({}))
  }

  const unlockWithConfirm = (): void => {
    if (requiresConfirm) {
      setError(null)
      setPending('unlock')
      return
    }
    doUnlock()
  }

  const toggle = (): void => {
    if (toggleDisabled) return
    if (!locked) {
      // Lock (secure) is always immediate.
      doLock()
      return
    }
    // Unlock is security-sensitive: gate it behind a confirm modal in the
    // compact inline control; fire immediately in the full layout.
    if (requiresConfirm) {
      setError(null)
      setPending('unlock')
      return
    }
    doUnlock()
  }

  const handleOpen = (): void => {
    if (busy) return
    if (requiresConfirm) {
      setError(null)
      setPending('open')
      return
    }
    doOpen()
  }

  const closeModal = (): void => {
    if (running) return
    setPending(null)
  }

  const confirm = async (): Promise<void> => {
    if (running || pending === null) return
    setError(null)
    setRunning(true)
    try {
      if (pending === 'unlock') {
        await cap?.unlock({})
      } else {
        await cap?.open({})
      }
      setPending(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setRunning(false)
    }
  }

  const label = locked
    ? t('uiLibrary.lockPanel.unlock', 'Unlock')
    : t('uiLibrary.lockPanel.lock', 'Lock')
  const confirmTitle =
    pending === 'open'
      ? t('uiLibrary.lockPanel.openDoorTitle', 'Open door?')
      : t('uiLibrary.lockPanel.unlockTitle', 'Unlock device?')
  const confirmDescription =
    pending === 'open'
      ? t('uiLibrary.lockPanel.openDoorBody', 'This will release the latch and open the door.')
      : t('uiLibrary.lockPanel.unlockBody', 'This will unlock the device.')
  const confirmLabel =
    pending === 'open'
      ? t('uiLibrary.lockPanel.confirmOpen', 'Confirm open')
      : t('uiLibrary.lockPanel.confirmUnlock', 'Confirm unlock')
  const confirmIcon =
    pending === 'open' ? (
      <DoorOpen className="h-4 w-4 text-warning" />
    ) : (
      <LockOpen className="h-4 w-4 text-warning" />
    )

  return (
    <div className={cn('inline-flex items-center', layout === 'full' ? 'gap-2' : 'gap-1')}>
      {state === null ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('uiLibrary.lockPanel.lock', 'Lock')}
            title={`${unknownStateLabel(t)}: ${t('uiLibrary.lockPanel.lock', 'Lock')}`}
            data-testid="lock-panel-lock"
            disabled={!available}
            onClick={(e) => {
              e.stopPropagation()
              doLock()
            }}
            className={cn(
              'text-foreground-muted',
              layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5 p-0',
            )}
          >
            <Lock className="h-3.5 w-3.5" />
            {layout === 'full' && <span>{t('uiLibrary.lockPanel.lock', 'Lock')}</span>}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('uiLibrary.lockPanel.unlock', 'Unlock')}
            title={`${unknownStateLabel(t)}: ${t('uiLibrary.lockPanel.unlock', 'Unlock')}`}
            data-testid="lock-panel-unlock"
            disabled={!available}
            onClick={(e) => {
              e.stopPropagation()
              unlockWithConfirm()
            }}
            className={cn(
              'text-foreground-muted',
              layout === 'full' ? 'h-7 gap-1.5 px-2 text-xs' : 'h-5 w-5 p-0',
            )}
          >
            <LockOpen className="h-3.5 w-3.5" />
            {layout === 'full' && <span>{t('uiLibrary.lockPanel.unlock', 'Unlock')}</span>}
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
            toggle()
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
          aria-label={t('uiLibrary.lockPanel.openDoor', 'Open door')}
          title={t('uiLibrary.lockPanel.openDoor', 'Open door')}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            handleOpen()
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

      {requiresConfirm && (
        <Dialog
          open={pending !== null}
          onOpenChange={(next) => {
            if (!next) closeModal()
          }}
        >
          <DialogContent width="sm" onClick={(e: MouseEvent) => e.stopPropagation()}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {confirmIcon}
                {confirmTitle}
              </DialogTitle>
              <DialogDescription>{confirmDescription}</DialogDescription>
            </DialogHeader>

            {error !== null && (
              <div className="mt-2 px-3 py-2 rounded border border-danger/40 bg-danger/10 text-xs text-danger">
                {error}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={running}
                onClick={() => closeModal()}
              >
                {t('uiLibrary.lockPanel.cancel', 'Cancel')}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                aria-label={confirmLabel}
                disabled={running}
                onClick={() => {
                  void confirm()
                }}
              >
                {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {confirmLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
