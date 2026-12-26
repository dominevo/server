import { useState, type ReactNode, type CSSProperties } from 'react'
import { useDeviceCapability } from '../../hooks/use-device-capability'
import { useDeviceCommand } from '../../hooks/use-device-command'
import { useUiText } from '../../contexts/ui-text'
import { useSirenQuestion } from '../hero-model/use-siren-question'
import { cn } from '../../lib/cn'
import type { SwitchStatus } from '@dominevo/types'
import type { ControlPanelProps } from './types'
import { UnknownPower } from './unknown-power'
import { switchOnKnown, unknownBusy, useControlState } from './use-unknown-state'

export function SwitchPanel({ trpc, deviceId, name, role, type }: ControlPanelProps): ReactNode {
  const t = useUiText()
  const { cap, slice, available, online } = useDeviceCapability<
    { setState: (i: { on: boolean }) => Promise<void> },
    SwitchStatus
  >({
    trpc,
    deviceId,
    cap: (d) => d.switch as { setState: (i: { on: boolean }) => Promise<void> } | undefined,
    slice: (d) => d.state.switch,
  })
  const display = slice
  const question = useSirenQuestion({ type, role, name })
  const runCommand = useDeviceCommand()
  const setPower = (
    target: { setState: (i: { on: boolean }) => Promise<void> },
    next: boolean,
  ): Promise<void> =>
    next
      ? question.ask(t('uiLibrary.switchPanel.turnOn', 'Turn on'), () =>
          target.setState({ on: true }),
        )
      : target.setState({ on: false })
  const [pending, setPending] = useState(false)
  const stateKind = useControlState(deviceId, cap !== undefined, switchOnKnown(display))
  if (stateKind === 'loading') return null
  if (display === undefined || display.on === null) {
    if (cap === undefined) return null
    return (
      <UnknownPower
        layout="inline"
        testId="switch-panel"
        busy={unknownBusy(display, available, online)}
        icon={null}
        canTurnOn={question.canSound}
        onPower={(next) => setPower(cap, next)}
      />
    )
  }
  const on = display.on === true
  const busy = pending || !available || (!on && !question.canSound)
  const knob: CSSProperties = {
    transform: on ? 'translateX(14px)' : 'translateX(2px)',
  }
  const toggle = (): void => {
    if (busy || !cap) return
    const next = !on
    setPending(true)
    runCommand(() => setPower(cap, next).finally(() => setPending(false)))
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      title={
        on
          ? t('uiLibrary.switchPanel.turnOff', 'Turn off')
          : t('uiLibrary.switchPanel.turnOn', 'Turn on')
      }
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation()
        void toggle()
      }}
      className={cn(
        'relative inline-flex h-4 w-7 items-center rounded-full border transition-colors flex-shrink-0',
        on ? 'bg-success/30 border-success/50' : 'bg-surface-hover border-border',
        busy && 'opacity-60',
      )}
    >
      <span
        className={cn(
          'absolute h-3 w-3 rounded-full transition-all',
          on ? 'bg-success' : 'bg-foreground-subtle',
        )}
        style={knob}
      />
    </button>
  )
}
