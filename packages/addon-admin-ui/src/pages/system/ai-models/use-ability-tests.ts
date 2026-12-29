/**
 * Runs the fixed tests of one model, one after the other. A pass and a wrong answer are the hub's
 * to keep, on the record. A test WITHOUT an answer says nothing of the model: the hub keeps the
 * function as it was, and the page only says what happened.
 */
import type { LlmRunAbilityTestResult } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AiModel, ModelAbility } from './model-facts'

/** `hub-silent`: the hub itself did not answer, so the outcome is not known. */
export type NoOutcome =
  | Extract<LlmRunAbilityTestResult, { status: 'refused' }>['reason']
  | 'hub-silent'

/** These would stop the next test too: the rest is not tried. */
const STOPS: readonly NoOutcome[] = [
  'unreachable',
  'preparing',
  'busy',
  'secret-unavailable',
  'profile-missing',
  'model-changed',
  'confirm-needed',
  'hub-silent',
]

export interface TestRun {
  readonly ref: string
  readonly queue: readonly ModelAbility[]
  /** The one being asked; `null` = none is running. */
  readonly running: ModelAbility | null
  readonly finished: readonly ModelAbility[]
  readonly without: Readonly<Partial<Record<ModelAbility, NoOutcome>>>
  /** Why the run ended before its end. */
  readonly stopped: NoOutcome | null
}

const idle = (ref: string): TestRun => ({
  ref,
  queue: [],
  running: null,
  finished: [],
  without: {},
  stopped: null,
})

export interface AbilityTestsApi {
  readonly run: TestRun
  readonly active: boolean
  /** Stop was pressed: the running test ends, the next does not start. */
  readonly stopping: boolean
  readonly start: (
    abilities: readonly ModelAbility[],
    confirmOnline: () => Promise<boolean>,
  ) => Promise<void>
  readonly stop: () => void
}

export function useAbilityTests(
  model: AiModel | undefined,
  onOutcome: () => Promise<void>,
): AbilityTestsApi {
  const system = useSystem()
  const ref = model?.ref ?? ''
  const [stored, setRun] = useState<TestRun>(() => idle(ref))
  const [stopping, setStopping] = useState(false)
  const halted = useRef(false)
  const busy = useRef(false)
  useEffect(
    () => () => {
      halted.current = true
    },
    [],
  )
  // What was found of another model is not drawn over this one.
  const run = stored.ref === ref ? stored : idle(ref)

  const start = useCallback(
    async (abilities: readonly ModelAbility[], confirmOnline: () => Promise<boolean>) => {
      if (model === undefined || abilities.length === 0 || busy.current) return
      busy.current = true
      halted.current = false
      setStopping(false)
      const ask = async (ability: ModelAbility, online: boolean) =>
        system.trpcClient.llm.runAbilityTest
          .mutate({
            addonId: model.row.addonId,
            profileId: model.row.id,
            ability,
            ...(online ? { confirmOnline: true } : {}),
          })
          .catch(() => null)
      try {
        let confirmed = false
        if (model.online === true) {
          confirmed = await confirmOnline()
          if (!confirmed) return
        }
        setRun((prev) => ({
          ...idle(model.ref),
          queue: abilities,
          without: prev.ref === model.ref ? without(prev.without, abilities) : {},
        }))
        for (const ability of abilities) {
          if (halted.current) break
          setRun((prev) => ({ ...prev, running: ability }))
          let answer = await ask(ability, confirmed)
          if (answer?.status === 'refused' && answer.reason === 'confirm-needed' && !confirmed) {
            // The page did not know that it is online; the hub does.
            confirmed = await confirmOnline()
            if (!confirmed) break
            answer = await ask(ability, true)
          }
          const reason: NoOutcome | null =
            answer === null ? 'hub-silent' : answer.status === 'refused' ? answer.reason : null
          if (reason === null) await onOutcome()
          const stops = reason !== null && STOPS.includes(reason)
          setRun((prev) => ({
            ...prev,
            running: null,
            finished: [...prev.finished, ability],
            without: reason === null ? prev.without : { ...prev.without, [ability]: reason },
            stopped: stops ? reason : null,
          }))
          if (stops) break
        }
      } finally {
        busy.current = false
        setStopping(false)
        setRun((prev) => ({ ...prev, queue: [], running: null }))
      }
    },
    [model, onOutcome, system],
  )

  return {
    run,
    active: run.queue.length > 0,
    stopping,
    start,
    stop: () => {
      halted.current = true
      setStopping(true)
    },
  }
}

function without(
  known: TestRun['without'],
  abilities: readonly ModelAbility[],
): TestRun['without'] {
  return Object.fromEntries(
    Object.entries(known).filter(([ability]) => !abilities.some((one) => one === ability)),
  )
}
