/**
 * What a rule test may CLAIM. Test now never says "sent" (the outbox is asynchronous), a refusal names its
 * condition, an empty dry-run is "nothing to evaluate" rather than "never fires", and the buttons are drawn
 * for a confirmed admin only (`pending` is not admin).
 */
import { describe, expect, it } from 'vitest'
import type { NcRuleTestResult, NcViewerRule } from '../nc-wire.js'
import {
  canDryRun,
  canTestNow,
  dryRunRecordLine,
  dryRunSummaryLine,
  NC_RULE_TEST_KEYS,
  ruleTestNowLines,
  runStillCurrent,
  withoutActions,
} from '../rule-test-result.js'

function outcome(over: Partial<NcRuleTestResult['outcomes'][number]> = {}): NcRuleTestResult['outcomes'][number] {
  return { ruleId: 'r1', ruleName: 'Rule', matched: true, cooldown: 'clear', enqueued: 2, targetIds: ['a', 'b'], ...over }
}

function result(over: Partial<NcRuleTestResult> = {}): NcRuleTestResult {
  return {
    recordId: 'synthetic:1',
    origin: 'synthetic',
    delivery: 'immediate',
    candidates: 1,
    outcomes: [outcome()],
    still: 'none',
    notes: [],
    trigger: 'person',
    planNotes: [],
    ...over,
  }
}

describe('dry-run lines', () => {
  it('a refusal names the condition that refused', () => {
    expect(dryRunRecordLine({ wouldFire: false, failedCondition: 'zones' })).toEqual({
      key: 'v2.nc.rules.test.failed',
      params: { condition: 'zones' },
    })
    expect(dryRunRecordLine({ wouldFire: false }).key).toBe('v2.nc.rules.test.notMatched')
    expect(dryRunRecordLine({ wouldFire: true }).key).toBe('v2.nc.rules.test.wouldFire')
  })

  it('an empty answer is "nothing to evaluate", a sensor rule is "cannot be replayed"', () => {
    expect(dryRunSummaryLine([], 'immediate').key).toBe('v2.nc.rules.test.noRecords')
    expect(dryRunSummaryLine([], 'device-event').key).toBe('v2.nc.rules.test.deviceEventUnsupported')
  })

  it('counts the firing records out of the evaluated ones', () => {
    expect(
      dryRunSummaryLine([{ wouldFire: true }, { wouldFire: false }, { wouldFire: false }], 'immediate'),
    ).toEqual({ key: 'v2.nc.rules.test.firingCount', params: { firing: 1, total: 3 } })
  })
})

describe('Test now lines', () => {
  it('says queued, never sent, with the live still marker', () => {
    const lines = ruleTestNowLines(result({ still: 'live' }))
    expect(lines[0]).toEqual({ key: 'v2.nc.rules.test.now.queued', params: { count: 2, targets: 2 } })
    expect(lines[1]?.key).toBe('v2.nc.rules.test.now.still.live')
  })

  it('a dropped event, a non-candidate and a refusal each say their own reason', () => {
    expect(ruleTestNowLines(result({ droppedBy: 'schedule' }))[0]).toEqual({
      key: 'v2.nc.rules.test.now.dropped',
      params: { reason: 'schedule' },
    })
    expect(ruleTestNowLines(result({ outcomes: [] }))[0]?.key).toBe('v2.nc.rules.test.now.notCandidate')
    expect(
      ruleTestNowLines(
        result({ outcomes: [outcome({ matched: false, failedCondition: 'zones', enqueued: 0, targetIds: [] })] }),
      )[0],
    ).toEqual({ key: 'v2.nc.rules.test.failed', params: { condition: 'zones' } })
    expect(
      ruleTestNowLines(result({ outcomes: [outcome({ enqueued: 0, targetIds: [] })] }))[0]?.key,
    ).toBe('v2.nc.rules.test.now.noneQueued')
  })

  it('plan notes and hub notes follow the verdict, hub text verbatim', () => {
    const lines = ruleTestNowLines(
      result({ planNotes: [{ conditionId: 'zones', note: 'not reproducible' }], notes: ['hub says hi'] }),
    )
    expect(lines.slice(1)).toEqual([
      { key: 'v2.nc.rules.test.note', params: { condition: 'zones', note: 'not reproducible' } },
      { key: 'v2.nc.rules.test.detail', params: { note: 'hub says hi' } },
    ])
  })

  it('a summary rule with nothing to report says so with every section read', () => {
    const lines = ruleTestNowLines(
      result({
        stateSummary: {
          recordId: 'synthetic:1',
          nothingToReport: true,
          split: 'rule',
          sections: [
            { id: 'battery', status: 'read', items: 0 },
            { id: 'streams', status: 'unavailable', items: 0 },
          ],
          rows: [],
        },
      }),
    )
    expect(lines.map((l) => l.key)).toEqual([
      'v2.nc.rules.test.now.summary.nothing',
      'v2.nc.rules.test.now.summary.sectionRead',
      'v2.nc.rules.test.now.summary.sectionUnavailable',
    ])
  })

  it('every key it can return exists in the list the locale spec walks', () => {
    const keys = new Set(NC_RULE_TEST_KEYS)
    for (const line of ruleTestNowLines(result({ still: 'unavailable' }))) expect(keys.has(line.key)).toBe(true)
  })
})

describe('who may test', () => {
  it('draws the dry-run for a confirmed admin and a detection rule only', () => {
    expect(canDryRun('admin', 'detection')).toBe(true)
    expect(canDryRun('pending', 'detection')).toBe(false)
    expect(canDryRun('not-admin', 'detection')).toBe(false)
    expect(canDryRun('admin', 'system')).toBe(false)
  })

  it('Test now needs a confirmed admin, a writable rule and a saved one', () => {
    const rule = { id: 'r1' } as NcViewerRule
    expect(canTestNow('admin', false, rule)).toBe(true)
    expect(canTestNow('admin', true, rule)).toBe(false)
    expect(canTestNow('admin', false, null)).toBe(false)
    expect(canTestNow('pending', false, rule)).toBe(false)
  })
})

describe('withoutActions', () => {
  it('drops the actions and the modes delivery, keeps the rest', () => {
    const sent = withoutActions({
      name: 'n',
      actions: [{ actionId: 'x' }],
      systemEventDelivery: { mode: 'modes', modes: [] },
    } as never)
    expect(sent).toEqual({ name: 'n' })
  })
})

describe('runStillCurrent', () => {
  it('shows a result only for the very form it ran on', () => {
    const form = { name: 'a' }
    const run = { input: form, output: ['r'] }
    expect(runStillCurrent(run, form)).toEqual(['r'])
    expect(runStillCurrent(run, { ...form })).toBeUndefined()
    expect(runStillCurrent(undefined, form)).toBeUndefined()
  })
})
