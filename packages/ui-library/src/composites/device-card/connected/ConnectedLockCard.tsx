import { DeviceFeature } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useLockDoorSensor } from '../../../hooks/use-lock-door-sensor'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { type OneShotThunk, useOneShotCommand } from '../../../hooks/use-one-shot-command'
import { LockCard } from '../scenes/lock/LockCard'
import { sinceText } from './since-text'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { UNKNOWN_LOCK, lockDoorOpen, lockReadingOf } from './lock-model'
import { useAgeTick } from './use-age-tick'
import { useCardCommon } from './use-card-common'
import { reportedCommand } from './use-command-notice'
import { useCardStateGate } from './use-card-state-gate'

/**
 * A lock (`lock-control`): lock, unlock and — when the device declares
 * `lock-open` — release the latch; the door is the contact a Customize link
 * names (D984), read from that sensor, never guessed from the lock.
 */
export function ConnectedLockCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const door = useLockDoorSensor(client, deviceId)
  const slice = useDeviceStateSlice(
    dev?.lockControl === undefined ? undefined : dev.state.lockControl,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const shot = useOneShotCommand()
  const cap = dev?.lockControl
  useAgeTick(display?.lastChangedAt)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const report = reportedCommand(runCommand, {
    fail: card.fail,
    succeed: card.succeed,
  })
  // One at a time: a second command never overtakes the one still on its way.
  const send = (command: OneShotThunk): void => {
    const claimed = shot.claim(command)
    if (claimed !== null) report(claimed)
  }
  const has = (method: string): boolean => card.implements('lock-control', method)
  const reading = display === undefined ? UNKNOWN_LOCK : lockReadingOf(display)
  return (
    <LockCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        busy: shot.inFlight,
        activity: reading.activity,
        since: sinceText(display?.lastChangedAt, Date.now(), t) ?? null,
        door,
        doorOpen: lockDoorOpen(door, reading.selfDoorOpen),
        canLock: has('lock'),
        canUnlock: has('unlock'),
        canOpen: has('open') && card.features.includes(DeviceFeature.LockOpen),
      }}
      actions={{
        ...card.actions,
        onLock: () => send(() => cap.lock({})),
        onUnlock: () => send(() => cap.unlock({})),
        onOpen: () => {
          const open = cap.open
          if (open !== undefined) send(() => open({}))
        },
      }}
    />
  )
}
