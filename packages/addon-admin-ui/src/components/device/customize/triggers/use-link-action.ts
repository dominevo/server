/**
 * The action half of the link dialog: the commanded device, which of its actions
 * the link runs and when it is turned off again. "Triggered by" fixes the device to
 * the page's; "Controls" lets the operator pick it, and a new pick starts from
 * that device's own default action, never from another device's.
 */
import { ON_FOR_MAX_SECONDS, switchRunLimitOf, type TemplateActionValue } from '@dominevo/types'
import { useState } from 'react'
import { deviceActions } from '../../../device-do-action/action-picker-model'
import { defaultActionOf } from '../../../device-do-action/default-action'
import { useDevicesBoundCaps } from '../../../device-do-action/use-device-bound-caps'
import { canTurnOff, DEFAULT_ON_FOR_SECONDS } from '../../../device-do-action/turn-off'
import type { TriggerSourceKind } from './linked-triggers-model'

/** The commanded device, as far as its actions and its run limit need it. */
export interface LinkTargetDevice {
  readonly id: number
  readonly name: string
  readonly stableId: string
  readonly type: string
  readonly role: string | null
}

/** The stored action an edit starts from. */
export interface StoredLinkAction {
  readonly targetDeviceId: number
  readonly action: TemplateActionValue
  readonly onForSeconds: number | null
  readonly onForAreaEmpty: boolean
  readonly onForSourceEnds: boolean
}

export interface LinkActionInput {
  /** The device the page fixes; null when the operator picks it. */
  readonly fixedTargetId: number | null
  readonly stored: StoredLinkAction | null
  readonly targetOf: (deviceId: number) => LinkTargetDevice | null
  /** The kind of source chosen so far: it decides the defaults of a new action. */
  readonly kind: TriggerSourceKind | null
}

export interface LinkActionDraft {
  readonly targetId: number | null
  readonly target: LinkTargetDevice | null
  readonly action: TemplateActionValue | null
  readonly holdable: boolean
  readonly hold: number | null
  readonly maxOnForSeconds: number
  /** The time counts from when the area is empty. It is stored only while an area limits the link. */
  readonly areaEmpty: boolean
  /** The time counts from when the source ends. It is stored only while every source has an end. */
  readonly sourceEnds: boolean
  readonly pickTarget: (deviceId: number | null) => void
  readonly pickAction: (action: TemplateActionValue | null) => void
  readonly pickHold: (seconds: number | null) => void
  readonly pickAreaEmpty: (areaEmpty: boolean) => void
  readonly pickSourceEnds: (sourceEnds: boolean) => void
}

export function useLinkAction({
  fixedTargetId,
  stored,
  targetOf,
  kind,
}: LinkActionInput): LinkActionDraft {
  const [targetPicked, setTargetPicked] = useState<number | null>(stored?.targetDeviceId ?? null)
  // Undefined: not touched, so the stored value or the default shows.
  const [actionPicked, setActionPicked] = useState<TemplateActionValue | null | undefined>()
  const [holdPicked, setHoldPicked] = useState<number | null | undefined>()
  const [areaEmptyPicked, setAreaEmptyPicked] = useState<boolean | null>(null)
  const [sourceEndsPicked, setSourceEndsPicked] = useState<boolean | null>(null)
  const targetId = fixedTargetId ?? targetPicked
  const target = targetId === null ? null : targetOf(targetId)
  const boundCaps = useDevicesBoundCaps(targetId === null ? [] : [targetId])
  const own = stored !== null && stored.targetDeviceId === targetId ? stored : null

  const defaultAction = (): TemplateActionValue | null => {
    // Not read yet is no default, never "it offers nothing" (D315).
    if (target === null || kind === null || boundCaps.data === undefined) return null
    const caps = boundCaps.data.get(target.id) ?? []
    return defaultActionOf(
      deviceActions({ id: target.id, type: target.type, caps }),
      kind === 'emitter',
    )
  }
  const action =
    actionPicked !== undefined ? actionPicked : own !== null ? own.action : defaultAction()
  // What follows motion or a detection is light for a while. A two-state reading has its own
  // way back, so what follows it is not taken back by a time unless the operator says so.
  const passing = kind === 'motion' || kind === 'camera' || kind === 'audio'
  const defaultHold = passing ? DEFAULT_ON_FOR_SECONDS : null
  const hold = holdPicked !== undefined ? holdPicked : own !== null ? own.onForSeconds : defaultHold

  return {
    targetId,
    target,
    action,
    holdable: action !== null && canTurnOff(action.actionId),
    hold,
    maxOnForSeconds:
      target === null
        ? ON_FOR_MAX_SECONDS
        : Math.min(ON_FOR_MAX_SECONDS, switchRunLimitOf(target.type, target.role).maxSeconds),
    areaEmpty: areaEmptyPicked ?? own?.onForAreaEmpty ?? false,
    // A new link from motion is proposed "when motion ends": the sensor still says motion when a
    // time counted from the start runs out. A stored link keeps the choice it has.
    sourceEnds: sourceEndsPicked ?? (own === null ? kind === 'motion' : own.onForSourceEnds),
    pickTarget: (deviceId) => {
      setTargetPicked(deviceId)
      setActionPicked(undefined)
      setHoldPicked(undefined)
      setAreaEmptyPicked(null)
      setSourceEndsPicked(null)
    },
    pickAction: setActionPicked,
    pickHold: setHoldPicked,
    pickAreaEmpty: setAreaEmptyPicked,
    pickSourceEnds: setSourceEndsPicked,
  }
}
