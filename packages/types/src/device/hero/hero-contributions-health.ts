/**
 * What is WRONG with a device, stated by the hero (planning#1422): the faults its provider reports
 * (`error`) and since when it is offline (`device-status`). Unread is absent, never "no fault", and
 * a time that is not known is absent, never invented (D315, D393).
 */
import { DeviceStatusSchema } from '../../capabilities/device-status.cap.js'
import {
  ErrorStatusSchema,
  type DeviceFault,
  type ErrorStatus,
} from '../../capabilities/error.cap.js'
import { contribution, type HeroContribution } from './hero-contribution-kit.js'
import { type Draft, type HeroPhrase, heroPhrase, heroValue } from './hero-draft.js'
import type { HeroFault } from './hero-model.js'

/** A moment the hub can state: a real one, not in the future. */
function knownMoment(at: number | null | undefined, now: number): number | undefined {
  return at != null && at > 0 && at <= now ? at : undefined
}

/** The provider's words, through its catalog entry when it names one; else the code; else "Fault". */
function faultLabel(fault: {
  readonly code: string | null
  readonly label: string | null
  readonly labelKey?: string | undefined
  readonly labelParams?: Readonly<Record<string, string>> | undefined
}): HeroPhrase {
  if (fault.label !== null && fault.label !== '') {
    if (fault.labelKey === undefined) return heroValue(fault.label)
    return {
      key: fault.labelKey,
      en: fault.label,
      ...(fault.labelParams === undefined ? {} : { params: fault.labelParams }),
    }
  }
  if (fault.code !== null && fault.code !== '') return heroValue(fault.code)
  return heroPhrase('health.fault', 'Fault')
}

/** Every fault the device raises, the principal first; a device that lists none has the principal alone. */
function raisedFaults(
  status: ErrorStatus,
): readonly (DeviceFault | Pick<ErrorStatus, 'code' | 'label' | 'severity'>)[] {
  if (status.faults !== undefined && status.faults.length > 0) return status.faults
  return [{ code: status.code, label: status.label, severity: status.severity }]
}

const errorContribution = contribution('error', ErrorStatusSchema, (slice, ctx) => {
  if (slice === undefined || slice.active === null) return {}
  if (!slice.active) return { faults: [] }
  // `since` is the start of the principal fault: the slice says nothing about the others.
  const since = knownMoment(slice.since, ctx.now)
  const faults = raisedFaults(slice).map(
    (f, i): Draft<HeroFault> => ({
      code: f.code === '' ? null : f.code,
      label: faultLabel(f),
      severity: f.severity,
      ...(i === 0 && since !== undefined ? { since } : {}),
    }),
  )
  return { faults }
})

const deviceStatusContribution = contribution('device-status', DeviceStatusSchema, (slice, ctx) => {
  // A placeholder is not an answer, and an online slice holds the last time the device came UP.
  if (slice === undefined || slice.online || slice.unknown === true) return {}
  const offlineSince = knownMoment(slice.lastChangedAt, ctx.now)
  return offlineSince === undefined ? {} : { offlineSince }
})

export const HEALTH_CONTRIBUTIONS: readonly HeroContribution[] = [
  errorContribution,
  deviceStatusContribution,
]
