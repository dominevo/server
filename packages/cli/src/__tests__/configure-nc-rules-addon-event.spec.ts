/**
 * The MCP rule builder never offers `addon-event` (planning#855): that kind needs
 * a declared kind id the builder cannot ask for, so a rule it built would be refused.
 */
import { describe, expect, it } from 'vitest'
import { ncRuleQuestionnaire } from '../mcp/configure-nc-rules.js'
import { notificationTargetAnswers } from './configure-fixtures.js'
import { fakeHub } from './ops-fake-hub.js'

const hubReads = {
  ...notificationTargetAnswers([
    { id: 'tg-1', name: 'Phone', kind: 'ntfy', enabled: true, config: {} },
  ]),
}

describe('the MCP system-rule builder and the addon-event kind', () => {
  it('does not offer addon-event among the system events', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, { type: 'system' })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    const choices = out.questions.find((q) => q.field === 'systemEvents')?.choices ?? []
    expect(choices.length).toBeGreaterThan(0)
    expect(choices.map((c) => c.value)).not.toContain('addon-event')
  })

  it('says addon-event is not a system event kind when asked for by name', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, { type: 'system', systemEvents: ['addon-event'] })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(out.problems).toContainEqual({
      field: 'systemEvents',
      problem: expect.stringMatching(/^"addon-event" is not a system event kind; valid kinds: /),
    })
  })
})
