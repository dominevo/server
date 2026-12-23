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
  /** The catalog model id (never the verdict file's name). */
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
  /** The verdicts could not be read: the reason, never "none". `olderRunner`: the node may not offer the read at all. */
  | { readonly status: 'unavailable'; readonly reason: string; readonly olderRunner: boolean }
  /** Nothing was ever tried on this device. */
  | { readonly status: 'none-recorded'; readonly note: string }
  /** Records exist for this device and none could be read: unknown, never "none" and never "outdated". */
  | {
      readonly status: 'unknown'
      readonly unreadable: number
      readonly notes: readonly string[]
    }
  | {
      readonly status: 'recorded'
      readonly loaded: readonly string[]
      readonly crashed: readonly CrashedModel[]
      /** A crash seen but not confirmed: a note, never a verdict. */
      readonly suspect: readonly string[]
      readonly stale: readonly StaleModel[]
      /** Verdict files of models no catalog entry owns any more: history, never a verdict. */
      readonly notInCatalog: readonly string[]
      /** Verdict files of this device (or of no named device) that could not be read. */
      readonly unreadable: number
      /** What the node itself says it could not cover (bounds hit, a runtime it could not compare). */
      readonly notes: readonly string[]
      /** The runtime the current verdicts were measured under; null when none says. */
      readonly runtime: string | null
    }

const NOT_TRIED =
  'No model has been tried on this device yet (the node saved no load verdict for it), so this does not show that models run on it.'

/**
 * What a node without `getAcceleratorVerdicts` answers: tRPC's `No procedure found`, the
 * cap router's `Capability "x" has no method "y"` and the node dispatchers'
 * `method "y" not found on cap "x"` / `Method "y" not found on "x"`. A bare "not found" is
 * any other error and is reported as itself.
 */
const MISSING_METHOD = /no procedure found|has no method "|method "[^"]*" not found on (?:cap )?"/i

/** The read's own shape check failed: a runner older than the answer this tool expects (no `modelId` / `notes`). */
const OLD_SHAPE = /: unexpected answer \(/

const OLD_SHAPE_REASON =
  "the node's pipeline runner answered in an older format (no model ids or notes in the saved verdicts)"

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
    const failed = input.read
    return {
      status: 'unavailable',
      reason:
        failed === null
          ? 'the verdicts were not requested'
          : OLD_SHAPE.test(failed.reason)
            ? OLD_SHAPE_REASON
            : failed.reason,
      olderRunner:
        failed !== null &&
        (failed.noProvider === true ||
          MISSING_METHOD.test(failed.reason) ||
          OLD_SHAPE.test(failed.reason)),
    }
  }
  const result = input.read.value
  if (result.status === 'unreadable') {
    return { status: 'unavailable', reason: result.reason, olderRunner: false }
  }
  if (result.status === 'none-recorded') return { status: 'none-recorded', note: NOT_TRIED }
  const own = result.entries.filter((e) => input.onDevice(e.deviceKey))
  // A corrupt file counts against the device its NAME carries, or every device when it names none.
  const unreadable = result.skipped.filter(
    (f) => f.deviceKey === null || input.onDevice(f.deviceKey),
  ).length
  if (own.length === 0) {
    return unreadable > 0
      ? { status: 'unknown', unreadable, notes: result.notes }
      : { status: 'none-recorded', note: NOT_TRIED }
  }
  const inCatalog = own.filter((e) => e.modelId !== null)
  const current = inCatalog.filter((e) => e.staleReason === null)
  const stale = inCatalog
    .filter((e) => e.staleReason !== null)
    .map(
      (e): StaleModel => ({
        model: e.modelId ?? e.model,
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
    notInCatalog: [
      ...new Set(own.filter((e) => e.modelId === null).map((e) => e.model)),
    ].toSorted(),
    unreadable,
    notes: result.notes,
    runtime: current.find((e) => e.runtime !== null)?.runtime ?? null,
  }
}

function names(entries: readonly AcceleratorVerdictEntry[], verdict: string): readonly string[] {
  return entries
    .filter((e) => e.verdict === verdict)
    .map((e) => e.modelId ?? e.model)
    .toSorted()
}

function crashed(e: AcceleratorVerdictEntry): CrashedModel {
  return {
    model: e.modelId ?? e.model,
    deviceKey: e.deviceKey,
    crashCount: e.crashCount,
    lastCrashAt: e.lastCrashAtMs === null ? null : new Date(e.lastCrashAtMs).toISOString(),
    detail: e.detail,
  }
}

function recordsText(count: number): string {
  return `${count} saved record${count === 1 ? '' : 's'}`
}

/** What the node could not cover, in words: appended to every sentence about recorded verdicts. */
export function modelCheckCaveats(check: ModelCheck): string {
  if (check.status !== 'recorded' && check.status !== 'unknown') return ''
  const parts: string[] = []
  if (check.status === 'recorded' && check.notInCatalog.length > 0) {
    parts.push(
      `Saved verdicts of models no longer in the catalog (${check.notInCatalog.join(', ')}) say nothing about the models in use.`,
    )
  }
  if (check.status === 'recorded' && check.unreadable > 0) {
    parts.push(`${recordsText(check.unreadable)} could not be read.`)
  }
  parts.push(...check.notes)
  return parts.join(' ')
}

/** The sentence about models that goes after "the node offers ...". */
export function modelCheckSentence(check: ModelCheck): string {
  switch (check.status) {
    case 'not-covered':
      return check.note
    case 'unavailable':
      return check.olderRunner
        ? `Whether models load on it could not be checked: this node's pipeline runner does not offer the saved-verdict read as this tool expects it: it runs an older version, so update the node (${check.reason}); this does not show that models run.`
        : `Whether models load on it could not be checked (${check.reason}); this does not show that models run.`
    case 'none-recorded':
      return check.note
    case 'unknown':
      return `${recordsText(check.unreadable)} could not be read, so whether models load on it is unknown; this does not show that models run. ${check.notes.join(' ')}`.trim()
    case 'recorded': {
      const parts: string[] = []
      if (check.loaded.length > 0) parts.push(`Models that loaded: ${check.loaded.join(', ')}.`)
      if (check.suspect.length > 0) {
        parts.push(`A crash was seen once, not confirmed: ${check.suspect.join(', ')}.`)
      }
      if (check.loaded.length === 0 && check.suspect.length === 0 && check.stale.length > 0) {
        parts.push(
          'The saved load verdicts that could be read are outdated (the model or the runtime changed since), so no model is shown to run on it.',
        )
      }
      if (parts.length === 0 && check.notInCatalog.length === 0) {
        parts.push('No saved load verdict that could be read shows a model running on it.')
      }
      const caveats = modelCheckCaveats(check)
      return [...parts, caveats].filter((p) => p !== '').join(' ')
    }
  }
}
