/**
 * rule-test-result — what a rule test SAYS, as i18n lines.
 *
 * Two answers: the DRY-RUN evaluates the unsaved draft against recent records and sends nothing (one line
 * per record plus a count); TEST NOW fires the saved rule for real (one verdict, then what the plan could
 * not reproduce, then the hub's own notes).
 *
 * Pure, and it returns keys plus params — never English. The one exception is text the HUB wrote (a plan
 * note, a server note): it rides as a param, verbatim. TEST NOW never says "sent": delivery is
 * asynchronous through the durable outbox, so the most this side can claim is "queued".
 */
import { isSystemRuleKind } from '@dominevo/types/client'
import type { NcRuleKind } from '@dominevo/types'
import type { AdminVerdict } from './admin-verdict.js'
import type {
  NcDelivery,
  NcDryRunRecord,
  NcRuleInput,
  NcRuleTestResult,
  NcRuleTestSummary,
  NcViewerRule,
} from './nc-wire.js'

export interface RuleTestLine {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

const PREFIX = 'v2.nc.rules.test'

/** Every key this module can return — the locale spec walks it. */
export const NC_RULE_TEST_KEYS: readonly string[] = [
  `${PREFIX}.wouldFire`,
  `${PREFIX}.failed`,
  `${PREFIX}.notMatched`,
  `${PREFIX}.firingCount`,
  `${PREFIX}.noRecords`,
  `${PREFIX}.deviceEventUnsupported`,
  `${PREFIX}.note`,
  `${PREFIX}.detail`,
  `${PREFIX}.now.queued`,
  `${PREFIX}.now.noneQueued`,
  `${PREFIX}.now.notCandidate`,
  `${PREFIX}.now.dropped`,
  `${PREFIX}.now.still.live`,
  `${PREFIX}.now.still.unavailable`,
  `${PREFIX}.now.still.unattachable`,
  `${PREFIX}.now.summary.queued`,
  `${PREFIX}.now.summary.queuedPerCategory`,
  `${PREFIX}.now.summary.noneQueued`,
  `${PREFIX}.now.summary.nothing`,
  `${PREFIX}.now.summary.sectionRead`,
  `${PREFIX}.now.summary.sectionUnavailable`,
]

/** The verdict fields a line is decided from. */
export type RuleTestVerdict = Pick<NcDryRunRecord, 'wouldFire' | 'failedCondition'>

/** A refusal names the condition that refused, when the hub named one. */
function refusalLine(failedCondition: string | undefined): RuleTestLine {
  return failedCondition === undefined
    ? { key: `${PREFIX}.notMatched` }
    : { key: `${PREFIX}.failed`, params: { condition: failedCondition } }
}

/** One evaluated record of a dry-run. */
export function dryRunRecordLine(result: RuleTestVerdict): RuleTestLine {
  return result.wouldFire ? { key: `${PREFIX}.wouldFire` } : refusalLine(result.failedCondition)
}

/**
 * The line over the dry-run's record list. A device-event rule cannot be dry-run (no store of past sensor
 * events), and an empty answer means there was nothing to evaluate — neither may read as "never fires".
 */
export function dryRunSummaryLine(
  results: readonly RuleTestVerdict[],
  delivery: NcDelivery,
): RuleTestLine {
  if (delivery === 'device-event') return { key: `${PREFIX}.deviceEventUnsupported` }
  if (results.length === 0) return { key: `${PREFIX}.noRecords` }
  return {
    key: `${PREFIX}.firingCount`,
    params: { firing: results.filter((r) => r.wouldFire).length, total: results.length },
  }
}

const STILL_KEYS: Readonly<Record<NcRuleTestResult['still'], string | null>> = {
  live: `${PREFIX}.now.still.live`,
  unavailable: `${PREFIX}.now.still.unavailable`,
  unattachable: `${PREFIX}.now.still.unattachable`,
  none: null,
}

/** A STATE-SUMMARY rule's test: the summary was built NOW. Nothing to report is an answer, never "dropped". */
function summaryVerdict(
  result: NcRuleTestResult,
  summary: NcRuleTestSummary,
): readonly RuleTestLine[] {
  if (summary.nothingToReport) {
    return [
      { key: `${PREFIX}.now.summary.nothing` },
      ...summary.sections.map((section): RuleTestLine => {
        if (section.status === 'unavailable') {
          return {
            key: `${PREFIX}.now.summary.sectionUnavailable`,
            params: { section: section.id },
          }
        }
        return {
          key: `${PREFIX}.now.summary.sectionRead`,
          params: { section: section.id, items: section.items },
        }
      }),
    ]
  }
  const count = summary.rows.reduce((sum, row) => sum + row.enqueued, 0)
  if (count === 0) return [{ key: `${PREFIX}.now.summary.noneQueued` }]
  const targets = result.outcomes[0]?.targetIds.length ?? 0
  if (summary.split === 'section') {
    const sections = summary.rows
      .flatMap((row) => (row.section !== undefined ? [row.section] : []))
      .map((id) => `${id} (${String(summary.sections.find((s) => s.id === id)?.items ?? 0)})`)
      .join(', ')
    return [{ key: `${PREFIX}.now.summary.queuedPerCategory`, params: { count, targets, sections } }]
  }
  return [{ key: `${PREFIX}.now.summary.queued`, params: { count, targets } }]
}

/** The verdict of a real test — the first line, always present. */
function testNowVerdict(result: NcRuleTestResult): readonly RuleTestLine[] {
  if (result.stateSummary !== undefined) return summaryVerdict(result, result.stateSummary)
  if (result.droppedBy !== undefined) {
    return [{ key: `${PREFIX}.now.dropped`, params: { reason: result.droppedBy } }]
  }
  const outcome = result.outcomes[0]
  if (outcome === undefined) {
    return [{ key: `${PREFIX}.now.notCandidate`, params: { trigger: result.trigger } }]
  }
  if (!outcome.matched) return [refusalLine(outcome.failedCondition)]
  if (outcome.enqueued === 0) return [{ key: `${PREFIX}.now.noneQueued` }]
  const still = STILL_KEYS[result.still]
  return [
    {
      key: `${PREFIX}.now.queued`,
      params: { count: outcome.enqueued, targets: outcome.targetIds.length },
    },
    ...(still !== null ? [{ key: still }] : []),
  ]
}

/** Everything a real test answers with: verdict, plan notes, hub notes. */
export function ruleTestNowLines(result: NcRuleTestResult): readonly RuleTestLine[] {
  return [
    ...testNowVerdict(result),
    ...result.planNotes.map((note) => ({
      key: `${PREFIX}.note`,
      params: { condition: note.conditionId, note: note.note },
    })),
    ...result.notes.map((note) => ({ key: `${PREFIX}.detail`, params: { note } })),
  ]
}

/**
 * Both tests are admin-only on the hub, so they are drawn only on a CONFIRMED admin verdict — `pending` is
 * not admin. The dry-run is never drawn for a system rule: it replays persisted DETECTION records, and
 * there is none behind "a node went offline", so it would say "nothing matched" for a rule that works.
 */
export function canDryRun(verdict: AdminVerdict, kind: NcRuleKind): boolean {
  return verdict === 'admin' && !isSystemRuleKind(kind)
}

/** Test now fires what the hub STORED: a new rule has no id to fire, and a read-only rule is not the caller's to exercise. */
export function canTestNow(
  verdict: AdminVerdict,
  readOnly: boolean,
  rule: NcViewerRule | null,
): rule is NcViewerRule {
  return verdict === 'admin' && !readOnly && rule !== null
}

/** What a dry run is sent: the draft without actions, and without the modes delivery. */
export type NcDryRunRule = Omit<NcRuleInput, 'actions' | 'systemEventDelivery'> & {
  readonly systemEventDelivery?: Exclude<
    NcRuleInput['systemEventDelivery'],
    { readonly mode: 'modes' } | undefined
  >
}

/**
 * The draft minus `actions` (a dry run judges which records MATCH; it runs no Action, and sending Action
 * ids would fail the whole run on a field it never reads) and minus the combined-moments delivery, which
 * says WHEN a rule speaks and which a dry run never reads.
 */
export function withoutActions(rule: NcRuleInput): NcDryRunRule {
  const { actions: _actions, systemEventDelivery, ...rest } = rule
  return systemEventDelivery === undefined || systemEventDelivery.mode === 'modes'
    ? rest
    : { ...rest, systemEventDelivery }
}

/** A finished test, remembered with the exact input it ran on. */
export interface RuleTestRun<I, O> {
  readonly input: I
  readonly output: O
}

/**
 * A result describes the form it was run on: once the draft changed (a new object, since every edit
 * builds one), the list would answer for a rule that no longer exists, so it is not shown.
 */
export function runStillCurrent<I, O>(run: RuleTestRun<I, O> | undefined, input: I): O | undefined {
  return run !== undefined && run.input === input ? run.output : undefined
}
