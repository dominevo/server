import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { useOneShotCommand } from '../../../hooks/use-one-shot-command'
import { AutomationCard, ButtonCard, ScriptCard } from '../scenes/action/ActionCards'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { sinceText } from './since-text'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCommand } from './use-command-notice'
import { CardStateShell } from './CardStateShell'
import { useCardStateGate } from './use-card-state-gate'

/** A `button`: fire-only, so the card is a press and nothing else. */
export function ConnectedButtonCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const cap = dev?.button
  if (cap === undefined) return <CardStateShell deviceId={deviceId} bound={false} />
  return (
    <ButtonCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        pressable: card.implements('button', 'press'),
      }}
      actions={{
        ...card.actions,
        onPress: () => {
          Promise.resolve(cap.press({})).then(card.succeed, card.fail)
        },
      }}
    />
  )
}

/** A script (`script-runner`): run and stop; 0 on `lastRunAt` means it never ran. */
export function ConnectedScriptCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(
    dev?.scriptRunner === undefined ? undefined : dev.state.scriptRunner,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  // Run is one-shot: a double tap must not run the script twice (D1061).
  const runShot = useOneShotCommand()
  const cap = dev?.scriptRunner
  useAgeTick(display?.lastRunAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const send = reportedCommand(runCommand, card)
  return (
    <ScriptCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        running: display?.isRunning ?? null,
        lastRun:
          display === undefined ? null : (sinceText(display.lastRunAt, Date.now(), t) ?? null),
        lastError: display?.lastError ?? null,
        runnable: card.implements('script-runner', 'run'),
        stoppable: card.implements('script-runner', 'stop'),
        runPending: runShot.inFlight,
      }}
      actions={{
        ...card.actions,
        onRun: () => {
          const command = runShot.claim(() => cap.run({}))
          if (command !== null) send(command)
        },
        onStop: () => send(() => cap.stop({})),
      }}
    />
  )
}

/**
 * An automation (`automation-control`): enable / disable and a manual run.
 * `isRunning` is never written by the provider, so the card does not claim it.
 */
export function ConnectedAutomationCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const slice = useDeviceStateSlice(
    dev?.automationControl === undefined ? undefined : dev.state.automationControl,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.automationControl
  useAgeTick(display?.lastTriggeredAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const send = reportedCommand(runCommand, card)
  const has = (method: string): boolean => card.implements('automation-control', method)
  return (
    <AutomationCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        enabled: display?.enabled ?? null,
        lastTriggered:
          display === undefined
            ? null
            : (sinceText(display.lastTriggeredAt, Date.now(), t) ?? null),
        lastError: display?.lastError ?? null,
        switchable: has('enable') && has('disable'),
        triggerable: has('trigger'),
      }}
      actions={{
        ...card.actions,
        onEnabled: (enabled) => send(() => (enabled ? cap.enable({}) : cap.disable({}))),
        onTrigger: () => send(() => cap.trigger({})),
      }}
    />
  )
}
