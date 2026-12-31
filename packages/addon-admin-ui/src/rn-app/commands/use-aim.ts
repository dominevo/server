/**
 * A thermostat pressed again and again: the number moves at each press and only the last one is sent.
 * Leaving the page or the app before that sends nothing.
 */
import type { DeviceTile } from '@dominevo/types'
import { useKitFrameActive } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useRef, useState } from 'react'
import { stepperOf } from '../../dashboards/model/large-form'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { STEP_WAIT_MS, steppedTo } from '../../dashboards/model/tile-command'

export interface Aim {
  readonly aimed: number | undefined
  /** Absent where the tile offers no temperature to set. */
  readonly step: ((by: -1 | 1) => void) | undefined
}

export function useAim(tile: DeviceTile | undefined, send: (ask: TileAsk) => void): Aim {
  const active = useKitFrameActive()
  const [aimed, setAimed] = useState<number>()
  const waiting = useRef<number | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef(send)
  latest.current = send

  const drop = useCallback(() => {
    clearTimeout(timer.current)
    waiting.current = undefined
    setAimed(undefined)
  }, [])
  useEffect(() => {
    if (!active) drop()
  }, [active, drop])
  useEffect(() => () => clearTimeout(timer.current), [])

  const stepper = tile && stepperOf(tile, 'setpoint')
  const from = tile?.thermal?.target ?? stepper?.value ?? null
  const step = useCallback(
    (by: -1 | 1) => {
      const at = waiting.current ?? from
      if (!stepper || !tile || at === null) return
      const next = steppedTo(at, by * stepper.step, stepper.min, stepper.max)
      waiting.current = next
      setAimed(next)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        drop()
        latest.current({ command: stepper.command, label: tile.name, value: next })
      }, STEP_WAIT_MS)
    },
    [stepper, tile, from, drop],
  )
  return { aimed, step: stepper && from !== null ? step : undefined }
}
