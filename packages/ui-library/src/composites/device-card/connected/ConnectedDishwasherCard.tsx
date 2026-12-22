import { type ReactElement, useEffect, useRef, useState } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useUiText } from '../../../contexts/ui-text'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import { useDeviceCommand } from '../../../hooks/use-device-command'
import { ApplianceCard } from '../scenes/appliance/ApplianceCard'
import {
  cycleEndsAt,
  type DishwasherProgramName,
  dishwasherPhase,
  dishwasherPrograms,
  dishwasherStartBlocked,
  programNamesFromOptions,
} from './appliance-model'
import type { ConnectedCardProps } from './ConnectedPlugCard'
import { useCardCommon } from './use-card-common'
import { reportedCommand } from './use-command-notice'
import { useSwitchPower } from './use-switch-power'
import { useCardStateGate } from './use-card-state-gate'

interface ProgramCatalogue {
  readonly getOptions?: (input?: unknown) => Promise<unknown>
}

function isOptionsLoader(value: unknown): value is (input?: unknown) => Promise<unknown> {
  return typeof value === 'function'
}

function catalogueLoader(cap: object | undefined): ProgramCatalogue['getOptions'] {
  if (cap === undefined || !('getOptions' in cap)) return undefined
  const load = cap.getOptions
  if (!isOptionsLoader(load)) return undefined
  return (input?: unknown) => Promise.resolve(load(input))
}

/**
 * The cap's program names, when `getOptions` answers. A missing method or a
 * failed read leaves the catalogue empty: the card then derives the label
 * from the program key.
 */
function useDishwasherProgramCatalog(
  deviceId: number,
  cap: object | undefined,
): readonly DishwasherProgramName[] {
  const [programs, setPrograms] = useState<readonly DishwasherProgramName[]>([])
  const capRef = useRef(cap)
  capRef.current = cap
  const canLoad = catalogueLoader(cap) !== undefined
  useEffect(() => {
    const load = catalogueLoader(capRef.current)
    if (load === undefined) return
    let live = true
    void load({ deviceId }).then(
      (value) => {
        if (live) setPrograms(programNamesFromOptions(value))
      },
      () => {
        if (live) setPrograms([])
      },
    )
    return () => {
      live = false
    }
  }, [deviceId, canLoad])
  return programs
}

/**
 * A dishwasher that speaks for itself (the `dishwasher` cap): its programs,
 * the time left, power, start / pause / resume / stop — each drawn only when
 * the binding implements it, the start refused, with the machine's reason,
 * while the door is open or remote start is off. Its options and reminders are
 * not on the card: the device page shows them (`DishwasherOptionsPanel`).
 */
export function ConnectedDishwasherCard({
  deviceId,
  canActuate = true,
  orientation,
  showName = true,
}: ConnectedCardProps): ReactElement | null {
  const t = useUiText()
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, deviceId)
  const card = useCardCommon({ deviceId, canActuate })
  const power = useSwitchPower({ deviceId, card })
  const slice = useDeviceStateSlice(
    dev?.dishwasher === undefined ? undefined : dev.state.dishwasher,
  )
  const display = slice
  const runCommand = useDeviceCommand()
  const cap = dev?.dishwasher
  const catalog = useDishwasherProgramCatalog(deviceId, cap)
  const gate = useCardStateGate({
    deviceId,
    bound: cap !== undefined,
    known: display !== undefined,
    canActuate,
  })
  if (gate.shell !== null || cap === undefined) return gate.shell
  const send = reportedCommand(runCommand, {
    fail: card.fail,
    succeed: card.succeed,
  })
  const has = (method: string): boolean => card.implements('dishwasher', method)
  // No state: no program, no time left, no progress — only the commands.
  const phase = display === undefined ? 'unknown' : dishwasherPhase(display)
  const remaining = display?.remaining ?? null
  const cycle = phase === 'run' || phase === 'pause'
  return (
    <ApplianceCard
      orientation={orientation}
      showName={showName}
      model={{
        common: card.common,
        kind: 'dish',
        phase,
        phaseLabel: null,
        since: null,
        power: !has('setPower')
          ? null
          : display === undefined
            ? { on: null }
            : display.powerOn === null
              ? null
              : { on: display.powerOn },
        program: display === undefined ? null : dishwasherPrograms(display, true, catalog),
        controls: {
          start: has('start'),
          pause: has('pause'),
          resume: has('resume'),
          stop: has('stop'),
        },
        remainingMinutes: cycle && remaining !== null ? remaining / 60 : null,
        endsAt: phase === 'run' && remaining !== null ? cycleEndsAt(remaining) : null,
        progress: display?.progress ?? null,
        startBlocked: display === undefined ? null : dishwasherStartBlocked(display, t),
        errorLabel: display?.errorLabel ?? null,
        timer: power.timer,
      }}
      actions={{
        ...card.actions,
        onPower: (on) => send(() => cap.setPower({ on })),
        onProgram: (program) => send(() => cap.setProgram({ program })),
        onStart: () => send(() => cap.start({})),
        onPause: () => send(() => cap.pause({})),
        onResume: () => send(() => cap.resume({})),
        onStop: () => send(() => cap.stop({})),
        onTimerStart: power.onTimerStart,
        onTimerSave: power.onTimerSave,
        onTimerStop: power.onTimerStop,
      }}
    />
  )
}
