import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { RobotCard } from '../scenes/robot/RobotCard'
import type { CardCommon } from '../shell/model'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { UNKNOWN_ROBOT, mowerActivityOf, vacuumActivityOf } from './robot-model'
import { sinceText } from './since-text'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCall, reportedCommand } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

const noop = (): void => undefined

/** The robot's own battery reading stands in when no `battery` cap reports one. */
function withBattery(common: CardCommon, level: number | null): CardCommon {
  if (common.battery !== null || level === null) return common
  return { ...common, battery: { level } }
}

/** A robot vacuum (`vacuum-control`): clean, pause, stop, dock, locate, suction — each only when its binding implements it. */
export function ConnectedVacuumCard({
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
    dev?.vacuumControl === undefined ? undefined : dev.state.vacuumControl,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.vacuumControl
  useAgeTick(display?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const report = { fail: card.fail, succeed: card.succeed }
  const send = reportedCommand(runCommand, report)
  const call = reportedCall(report)
  const speeds = display?.availableFanSpeeds ?? []
  const has = (method: string): boolean => card.implements('vacuum-control', method)
  return (
    <RobotCard
      orientation={orientation}
      showName={showName}
      model={{
        common: withBattery(card.common, display?.batteryLevel ?? null),
        mower: false,
        activity: display === undefined ? UNKNOWN_ROBOT : vacuumActivityOf(display),
        since:
          display === undefined ? null : (sinceText(display.lastChangedAt, Date.now(), t) ?? null),
        suction:
          display !== undefined && speeds.length > 0
            ? { options: speeds, value: display.fanSpeed }
            : null,
        progress: display?.progress ?? null,
        controls: {
          start: has('start'),
          pause: has('pause'),
          dock: has('returnToBase'),
          stop: has('stop'),
          locate: has('locate'),
        },
        mapUrl: null,
      }}
      actions={{
        ...card.actions,
        onStart: () => send(() => cap.start({})),
        onPause: () => send(() => cap.pause({})),
        onDock: () => send(() => cap.returnToBase({})),
        onStop: () => send(() => cap.stop({})),
        onLocate: () => void call(() => cap.locate({})),
        onSuction: (speed) => send(() => cap.setFanSpeed({ speed })),
      }}
    />
  )
}

/** A robot mower (`lawn-mower-control`): mow, pause, dock; its code as the status line. */
export function ConnectedMowerCard({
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
    dev?.lawnMowerControl === undefined ? undefined : dev.state.lawnMowerControl,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.lawnMowerControl
  useAgeTick(display?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const report = { fail: card.fail, succeed: card.succeed }
  const send = reportedCommand(runCommand, report)
  const call = reportedCall(report)
  const has = (method: string): boolean => card.implements('lawn-mower-control', method)
  return (
    <RobotCard
      orientation={orientation}
      showName={showName}
      model={{
        common: withBattery(card.common, display?.batteryLevel ?? null),
        mower: true,
        activity: display === undefined ? UNKNOWN_ROBOT : mowerActivityOf(display),
        since:
          display === undefined ? null : (sinceText(display.lastChangedAt, Date.now(), t) ?? null),
        suction: null,
        progress: display?.progress ?? null,
        // The mower cap has no stop and no locate: those two are never drawn.
        controls: {
          start: has('startMowing'),
          pause: has('pause'),
          dock: has('dock'),
          stop: false,
          locate: false,
        },
        mapUrl: null,
      }}
      actions={{
        ...card.actions,
        onStart: () => send(() => cap.startMowing({})),
        onPause: () => send(() => cap.pause({})),
        // No `returning` activity in the cap: the mower reports docked only once it is.
        onDock: () => void call(() => cap.dock({})),
        onStop: noop,
        onLocate: noop,
        onSuction: noop,
      }}
    />
  )
}
