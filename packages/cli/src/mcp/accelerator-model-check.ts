/**
 * Do models load on the device the hub offers? (#1484)
 *
 * The node saves one load verdict per (model, device) when a model is first
 * loaded in a throwaway process (D910, D926); `pipeline-runner.getAcceleratorVerdicts`
 * serves them. This turns that answer into the part of `support_diagnose_accelerator`
 * that says "offered" is not "works": which models loaded, which crashed, and
 * what was not checked and why. Pure.
 *
 * A stale verdict (the model file or the runtime changed since) is history and
 * never counts as a current crash. A missing verdict is "not tried yet", never
 * "works" (D393); a failed read is its reason, never "none" (D315).
 */
import type { AcceleratorVerdictEntry, AcceleratorVerdictsResult } from '@dominevo/types'
import type { Read } from './ops-hub.js'

export interface CrashedModel {
  readonly model: string
  readonly deviceKey: string
  readonly crashCount: number
  /** ISO time of the last crash; null when the record carries none. */
  readonly lastCrashAt: string | null
  readonly detail: string
}

export interface StaleModel {
  readonly model: string
  readonly deviceKey: string
  readonly verdict: string
  readonly reason: string
}

export type ModelCheck =
  /** The kind of accelerator has no saved load verdict (only OpenVINO and Core ML probe). */
  | { readonly status: 'not-covered'; readonly note: string }
  /** The verdicts could not be read: the reason, never "none". */
  | { readonly status: 'unavailable'; readonly reason: string }
  /** Nothing was ever tried on this device. */
  | { readonly status: 'none-recorded'; readonly note: string }
  | {
      readonly status: 'recorded'
      readonly loaded: readonly string[]
      readonly crashed: readonly CrashedModel[]
      /** A crash seen but not confirmed: a note, never a verdict. */
      readonly suspect: readonly string[]
      readonly stale: readonly StaleModel[]
      /** Verdict files that were there and could not be used, each with the reason. */
      readonly skipped: readonly { readonly file: string; readonly reason: string }[]
      /** The runtime the current verdicts were measured under; null when none says. */
      readonly runtime: string | null
    }

const NOT_TRIED =
  'No model has been tried on this device yet (the node saved no load verdict for it), so this does not show that models run on it.'

export function modelCheckOf(input: {
  readonly covered: boolean
  readonly onDevice: (deviceKey: string) => boolean
  readonly read: Read<AcceleratorVerdictsResult> | null
}): ModelCheck {
  if (!input.covered) {
    return {
      status: 'not-covered',
      note: 'This kind of accelerator has no saved model-load verdict (only OpenVINO and Core ML devices are probed), so the check shows the device is offered, not that models run.',
    }
  }
  if (input.read === null || !input.read.ok) {
    return {
      status: 'unavailable',
      reason: input.read === null ? 'the verdicts were not requested' : input.read.reason,
    }
  }
  const result = input.read.value
  if (result.status === 'unreadable') return { status: 'unavailable', reason: result.reason }
  if (result.status === 'none-recorded') return { status: 'none-recorded', note: NOT_TRIED }
  const own = result.entries.filter((e) => input.onDevice(e.deviceKey))
  if (own.length === 0 && result.skipped.length === 0) {
    return { status: 'none-recorded', note: NOT_TRIED }
  }
  const current = own.filter((e) => e.staleReason === null)
  const stale = own
    .filter((e) => e.staleReason !== null)
    .map(
      (e): StaleModel => ({
        model: e.model,
        deviceKey: e.deviceKey,
        verdict: e.verdict,
        reason: e.staleReason ?? 'stale',
      }),
    )
  return {
    status: 'recorded',
    loaded: names(current, 'ok'),
    crashed: current.filter((e) => e.verdict === 'crashed').map(crashed),
    suspect: names(current, 'suspect'),
    stale,
    skipped: result.skipped,
    runtime: current.find((e) => e.runtime !== null)?.runtime ?? null,
  }
}

function names(entries: readonly AcceleratorVerdictEntry[], verdict: string): readonly string[] {
  return entries
    .filter((e) => e.verdict === verdict)
    .map((e) => e.model)
    .toSorted()
}

function crashed(e: AcceleratorVerdictEntry): CrashedModel {
  return {
    model: e.model,
    deviceKey: e.deviceKey,
    crashCount: e.crashCount,
    lastCrashAt: e.lastCrashAtMs === null ? null : new Date(e.lastCrashAtMs).toISOString(),
    detail: e.detail,
  }
}

/** The sentence about models that goes after "the node offers ...". */
export function modelCheckSentence(check: ModelCheck): string {
  switch (check.status) {
    case 'not-covered':
      return check.note
    case 'unavailable':
      return `Whether models load on it could not be checked (${check.reason}); this does not show that models run.`
    case 'none-recorded':
      return check.note
    case 'recorded': {
      const parts: string[] = []
      if (check.loaded.length > 0) parts.push(`Models that loaded: ${check.loaded.join(', ')}.`)
      if (check.suspect.length > 0) {
        parts.push(`A crash was seen once, not confirmed: ${check.suspect.join(', ')}.`)
      }
      if (parts.length === 0) {
        parts.push(
          'The only saved load verdicts are outdated (the model or the runtime changed since), so no model is shown to run on it.',
        )
      }
      return parts.join(' ')
    }
  }
}
