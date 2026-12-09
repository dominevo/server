/**
 * planning#1033: the rule questionnaire and the rule save read the same event
 * kinds, the schedule is shown in operator words, and a rule with no recipients
 * is not saved without an explicit flag.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ncRuleQuestionnaire, saveRule } from '../mcp/configure-nc-rules.js'
import { notificationTargetAnswers } from './configure-fixtures.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'

const oneTarget = notificationTargetAnswers([
  { id: 'tg-1', name: 'Phone', kind: 'ntfy', enabled: true, config: {} },
])
const noTarget = notificationTargetAnswers([])

const ruleBase = NcRuleInputSchema.parse({
  name: 'Night person',
  enabled: true,
  delivery: 'immediate',
  conditions: { classes: ['person'], source: 'pipeline' },
  targets: [{ targetId: 'tg-1' }],
  throttle: { cooldownSec: 60, scope: 'rule-device' },
  priority: 3,
})

describe('the system-rule questionnaire reads the same event kinds as the save', () => {
  it('accepts a device-events kind the save accepts', async () => {
    const { ctx } = fakeHub(oneTarget)
    const out = await ncRuleQuestionnaire(ctx, {
      type: 'system',
      systemEvents: ['device-offline'],
      recovery: 'no' as const,
      name: 'Offline',
      targets: ['Phone'],
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.conditions.systemEvent?.kinds).toEqual(['device-offline'])
  })

  it('offers the device-events kinds as choices', async () => {
    const { ctx } = fakeHub(oneTarget)
    const out = await ncRuleQuestionnaire(ctx, { type: 'system' })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    const values = out.questions
      .find((q) => q.field === 'systemEvents')
      ?.choices?.map((c) => c.value)
    expect(values).toContain('device-offline')
    expect(values).toContain('node-offline')
  })

  it('an unknown kind is refused with the valid kinds listed', async () => {
    const { ctx } = fakeHub(oneTarget)
    const out = await ncRuleQuestionnaire(ctx, { type: 'system', systemEvents: ['camera-offline'] })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(out.problems[0]?.problem).toMatch(/camera-offline.*valid kinds.*device-offline/)
  })

  it('mixed families are refused by the same validator the save uses', async () => {
    const { ctx } = fakeHub(oneTarget)
    const out = await ncRuleQuestionnaire(ctx, {
      type: 'system',
      systemEvents: ['device-offline', 'node-offline'],
      recovery: 'no' as const,
      name: 'x',
      targets: ['Phone'],
    })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(JSON.stringify(out.problems)).toMatch(/one rule per family/)
  })
})

describe('the save preview', () => {
  const schedule = {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 22 * 60, endMinute: 6 * 60 }],
    invert: true,
  }

  it('names a muted window as silent, not as quietHours', async () => {
    const { ctx } = fakeHub(oneTarget)
    const out = await saveRule(withWrites(ctx), { rule: { ...ruleBase, schedule } }, undefined)
    if (out.status !== 'dry-run') throw new Error(JSON.stringify(out))
    const text = JSON.stringify(out)
    expect(text).not.toMatch(/quietHours/)
    expect(text).toMatch(/silent from 22:00 to 06:00/)
  })

  it('names an active window as notifying only inside it', async () => {
    const { ctx } = fakeHub(oneTarget)
    const active = { windows: schedule.windows }
    const out = await saveRule(
      withWrites(ctx),
      { rule: { ...ruleBase, schedule: active } },
      undefined,
    )
    if (out.status !== 'dry-run') throw new Error(JSON.stringify(out))
    expect(JSON.stringify(out)).toMatch(/notifies only from 22:00 to 06:00 \(every day\)/)
  })

  it('names the days of a weekday-only window', async () => {
    const { ctx } = fakeHub(oneTarget)
    const weekdays = {
      windows: [{ days: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 18 * 60 }],
    }
    const out = await saveRule(
      withWrites(ctx),
      { rule: { ...ruleBase, schedule: weekdays } },
      undefined,
    )
    if (out.status !== 'dry-run') throw new Error(JSON.stringify(out))
    expect(JSON.stringify(out)).toMatch(/08:00 to 18:00 \(Mon Tue Wed Thu Fri\)/)
  })

  it('refuses a rule with no recipients unless the flag says so', async () => {
    const { ctx } = fakeHub(oneTarget)
    const rule = { ...ruleBase, targets: [] }
    const refused = await saveRule(withWrites(ctx), { rule }, undefined)
    expect(JSON.stringify(refused)).toMatch(/no recipients/)
    const allowed = await saveRule(withWrites(ctx), { rule, allowNoTargets: true }, undefined)
    if (allowed.status !== 'dry-run') throw new Error(JSON.stringify(allowed))
    expect(JSON.stringify(allowed)).toMatch(/nobody is told/)
  })

  it('says to create a notifier first when none exists', async () => {
    const { ctx } = fakeHub(noTarget)
    const out = await saveRule(withWrites(ctx), { rule: { ...ruleBase, targets: [] } }, undefined)
    expect(JSON.stringify(out)).toMatch(/create a notification target first/)
  })
})
