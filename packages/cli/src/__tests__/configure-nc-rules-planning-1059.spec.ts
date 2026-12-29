/**
 * planning#1059: the rule questionnaire covers parcels, active hours and the
 * recovery of a system alert; the save preview shows the STORED form; a list
 * tool reads the rules that exist.
 */
import type { HubClient } from '@dominevo/develop'
import { NcRuleInputSchema } from '@dominevo/types'
import { appRulesContractFixture } from '@dominevo/types/testing'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createPublicServer } from '../mcp/server.js'
import {
  interviewNcRule,
  listRules,
  ncRuleQuestionnaire,
  SAVE_RULE_TOOL,
  saveRule,
} from '../mcp/configure-nc-rules.js'
import type { McpContext } from '../mcp/context.js'
import { notificationTargetAnswers } from './configure-fixtures.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'

const hubAnswers = {
  ...notificationTargetAnswers([
    { id: 'tg-1', name: 'Phone', kind: 'ntfy', enabled: true, config: {} },
  ]),
  'deviceManager.listAll': [{ id: 7, name: 'Porch' }],
  'zones.listZones': [],
}

const detection = {
  type: 'detection' as const,
  cameras: [7],
  zones: [],
  quietHours: null,
  targets: ['Phone'],
  name: 'r',
}

async function clientOf(ctx: McpContext): Promise<HubClient> {
  const conn = await ctx.hub()
  if (!conn.ok) throw new Error('no hub')
  return conn.connection.client
}

describe('parcel rules', () => {
  it('class package with an immediate delivery is a problem', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await ncRuleQuestionnaire(ctx, {
      ...detection,
      delivery: 'immediate',
      classes: ['package'],
    })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(JSON.stringify(out.problems)).toMatch(/package-event/)
  })

  it('package-event with a phase is ready, with no classes', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await ncRuleQuestionnaire(ctx, {
      ...detection,
      delivery: 'package-event',
      packagePhase: 'delivered',
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.delivery).toBe('package-event')
    expect(out.rule.conditions.packagePhase).toBe('delivered')
    expect(out.rule.conditions.classes ?? []).toEqual([])
  })
})

describe('active hours', () => {
  it('a plain window, no invert', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await ncRuleQuestionnaire(ctx, {
      ...detection,
      classes: ['person'],
      delivery: 'immediate',
      quietHours: undefined,
      activeHours: { from: '20:00', to: '07:00' },
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.schedule?.windows[0]).toMatchObject({
      startMinute: 1200,
      endMinute: 420,
    })
    expect(out.rule.schedule?.invert).toBeFalsy()
  })

  it('quiet and active together is a problem', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await ncRuleQuestionnaire(ctx, {
      ...detection,
      classes: ['person'],
      delivery: 'immediate',
      quietHours: { from: '22:00', to: '06:00' },
      activeHours: { from: '20:00', to: '07:00' },
    })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(JSON.stringify(out.problems)).toMatch(/exclude each other/)
  })
})

describe('device-offline recovery: the preview is what is stored', () => {
  async function preview(recovery: boolean): Promise<string> {
    const { ctx } = fakeHub(hubAnswers)
    const out = await interviewNcRule(await clientOf(ctx), {
      type: 'system',
      systemEvents: ['device-offline'],
      name: 'Off',
      targets: ['Phone'],
      recovery: recovery ? 'yes' : 'no',
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    const result = await saveRule(withWrites(ctx), { rule: out.rule }, undefined)
    if (result.status !== 'dry-run') throw new Error(JSON.stringify(result))
    return JSON.stringify(result)
  }

  it('recovery false: the ready rule says no recovery and no picture', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await interviewNcRule(await clientOf(ctx), {
      type: 'system',
      systemEvents: ['device-offline'],
      name: 'Off',
      targets: ['Phone'],
      recovery: 'no',
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.systemEventDelivery).toMatchObject({
      mode: 'modes',
      onActivation: true,
      onDeactivation: false,
    })
    expect(out.rule.media?.image).toBe('none')
  })

  it('recovery false: only device-offline', async () => {
    expect(await preview(false)).toMatch(/"kinds":\["device-offline"\]/)
  })

  it('recovery true: device-offline and device-online', async () => {
    expect(await preview(true)).toMatch(/"kinds":\["device-offline","device-online"\]/)
  })

  it('asks the question when it is unanswered', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await ncRuleQuestionnaire(ctx, {
      type: 'system',
      systemEvents: ['device-offline'],
      name: 'Off',
      targets: ['Phone'],
    })
    if (out.status !== 'need-answers') throw new Error(JSON.stringify(out))
    expect(out.questions.map((q) => q.field)).toContain('recovery')
  })
})

describe('the rules list tool', () => {
  it('prints the rules the hub holds', async () => {
    const { ctx } = fakeHub({
      'notificationRules.listRules': {
        rules: [
          {
            id: 'r1',
            name: 'Night',
            enabled: true,
            delivery: 'immediate',
            conditions: { classes: ['person'] },
            targets: [{ targetId: 'tg-1' }, { targetId: 'tg-2' }],
            schedule: {
              windows: [
                {
                  days: [0, 1, 2, 3, 4, 5, 6],
                  startMinute: 1200,
                  endMinute: 420,
                },
              ],
            },
          },
        ],
      },
    })
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.rules[0]).toMatchObject({
      id: 'r1',
      name: 'Night',
      targets: 2,
      schedule: 'notifies only from 20:00 to 07:00 (every day)',
    })
  })
})

describe('the rules list covers every rule kind (planning#1020)', () => {
  const custom = (byAction: { readonly [action: string]: unknown }) => (input: unknown) => {
    const action = (input as { action: string }).action
    if (!(action in byAction)) throw new Error(`no fake action ${action}`)
    const answer = byAction[action]
    if (answer instanceof Error) throw answer
    return answer
  }
  const appRules = {
    rules: [
      {
        id: 'a1',
        addonId: 'calendars',
        kindId: 'digest',
        name: 'Week ahead',
        enabled: true,
        targets: { kind: 'ids', ids: ['t', 'u'] },
        summary: '07:00 · 7 days',
      },
      {
        id: 'd1',
        addonId: 'pipeline-analytics',
        kindId: 'device-report-everyone',
        name: 'Energy',
        enabled: true,
        targets: { kind: 'ids', ids: ['t'] },
        summary: 'Inverter · 08:00 · last 24 hours',
      },
    ],
    sources: [
      { addonId: 'calendars', status: 'ok' },
      { addonId: 'pipeline-analytics', status: 'ok' },
    ],
  }
  const answers = {
    'notificationRules.listRules': {
      rules: [{ id: 'e1', name: 'Door', enabled: true, delivery: 'immediate', targets: [] }],
    },
    'appRules.list': appRules,
    'addons.custom': custom({
      'nc.listCalendarEventsRules': {
        rules: [
          { id: 'c1', name: 'Waste', enabled: true, targets: [{ targetId: 't' }] },
          // Moved a moment ago: the calendars list it.
          { id: 'a1', name: 'Week ahead', enabled: true, targets: [{ targetId: 't' }] },
        ],
        canAuthor: true,
      },
      'nc.listSummaryRules': { rules: [{ id: 's1', name: 'Daily', enabled: false }] },
      'nc.listTimelapseRules': { rules: [{ id: 't1', name: 'Garden', enabled: true }] },
    }),
  }

  it('lists app, summary and timelapse rules next to the event rules, tagged by kind', async () => {
    const { ctx } = fakeHub(answers)
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.rules.map((r) => [r.id, r.kind])).toEqual([
      ['e1', 'event'],
      ['a1', 'app'],
      ['d1', 'app'],
      ['c1', 'calendar-events'],
      ['s1', 'summary'],
      ['t1', 'timelapse'],
    ])
    expect(out.rules.find((r) => r.id === 'a1')).toMatchObject({
      delivery: 'calendars/digest',
      schedule: '07:00 · 7 days',
      targets: 2,
    })
    expect(out.rules.find((r) => r.id === 'd1')).toMatchObject({
      delivery: 'pipeline-analytics/device-report-everyone',
      targets: 1,
    })
    expect(out.rules.find((r) => r.id === 'c1')?.targets).toBe(1)
    expect(out.rules.find((r) => r.id === 's1')?.enabled).toBe(false)
    expect(out.unreadKinds).toEqual([])
  })

  it('names a kind it could not read instead of dropping it silently', async () => {
    const { ctx } = fakeHub({
      ...answers,
      'addons.custom': custom({
        'nc.listCalendarEventsRules': new Error('boom'),
        'nc.listSummaryRules': { rules: [] },
        'nc.listTimelapseRules': { rules: [] },
      }),
    })
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.rules.map((r) => r.id)).toEqual(['e1', 'a1', 'd1'])
    expect(out.unreadKinds).toEqual(['calendar-events'])
  })

  it('an add-on that did not answer is named, and its silence is not "no rules"', async () => {
    const { ctx } = fakeHub({
      ...answers,
      'appRules.list': { rules: [], sources: [{ addonId: 'calendars', status: 'unavailable' }] },
    })
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.unreadKinds).toEqual(['app'])
  })

  it('reads the contract example; a rule with no destination counts zero, never all devices', async () => {
    const { ctx } = fakeHub({
      ...answers,
      'appRules.list': {
        ...appRulesContractFixture.list,
        rules: [...appRulesContractFixture.list.rules, appRulesContractFixture.ruleToOwnDevices],
      },
    })
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.rules.filter((r) => r.kind === 'app').map((r) => [r.id, r.targets])).toEqual([
      ['d-1', 1],
      ['reminders:u-anna', 0],
      ['w-1', 'not-shown'],
      ['reminders:u-bea', 'own-devices'],
    ])
  })

  it('a rule it cannot read is said, and takes no other rule with it', async () => {
    const [rule] = appRules.rules
    const { ctx } = fakeHub({
      ...answers,
      'appRules.list': {
        rules: [
          { ...rule, id: 'a2', targets: { kind: 'a-later-kind' } },
          { ...rule, targets: { kind: 'own-devices' } },
          { ...rule, id: 'a3', targets: { kind: 'not-shown' } },
        ],
        sources: appRules.sources,
      },
    })
    const out = await listRules(await clientOf(ctx))
    if (out.status !== 'ok') throw new Error(JSON.stringify(out))
    expect(out.rules.filter((r) => r.kind === 'app')).toMatchObject([
      { id: 'a1', targets: 'own-devices' },
      { id: 'a3', targets: 'not-shown' },
    ])
    expect(out.unreadKinds).toEqual(['app'])
  })
})

describe('the REGISTERED rules list tool', () => {
  it('answers through the server registration', async () => {
    const { ctx } = fakeHub({
      'notificationRules.listRules': {
        rules: [
          {
            id: 'r9',
            name: 'Door',
            enabled: false,
            delivery: 'package-event',
            targets: [],
          },
        ],
      },
    })
    const server = createPublicServer({
      toolsets: ['configure'],
      context: ctx,
      versionPreflight: false,
    })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(b)
    const res = await client.callTool({
      name: 'configure_notification_rules_list',
      arguments: {},
    })
    const body = JSON.stringify(res)
    expect(body).toContain('Door')
    expect(body).toContain('package-event')
    expect(body).toContain('always active')
  })
})

describe('the REGISTERED save tool', () => {
  it('advertises what the notification opens on, and passes an explicit clear through', async () => {
    const { ctx } = fakeHub({
      ...hubAnswers,
      'notificationRules.getRule': { rule: { id: 'r1', name: 'old', opensOn: 'live' } },
    })
    const server = createPublicServer({
      toolsets: ['configure'],
      context: withWrites(ctx),
      versionPreflight: false,
    })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(b)
    const tool = (await client.listTools()).tools.find((t) => t.name === SAVE_RULE_TOOL)
    expect(JSON.stringify(tool?.inputSchema.properties?.['rule'])).toContain('opensOn')
    const res = await client.callTool({
      name: SAVE_RULE_TOOL,
      arguments: {
        ruleId: 'r1',
        rule: {
          name: 'r',
          delivery: 'immediate',
          conditions: { classes: ['person'] },
          targets: [],
        },
        allowNoTargets: true,
        clear: ['opensOn'],
      },
    })
    const [content] = z.array(z.object({ text: z.string() })).parse(res.content)
    expect(JSON.parse(content?.text ?? '')).toMatchObject({ dryRun: { clears: ['opensOn'] } })
  })
})

describe('the create preview shows the media policy as the store keeps it', () => {
  it('a picture choice of an older editor is previewed as the clean scene it is stored as', async () => {
    const { ctx } = fakeHub(hubAnswers)
    const out = await interviewNcRule(await clientOf(ctx), {
      type: 'detection',
      cameras: [7],
      zones: [],
      quietHours: null,
      targets: ['Phone'],
      name: 'r',
      delivery: 'immediate',
      classes: ['person'],
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.media).toEqual({ image: 'clean' })
    const older = { image: 'scene-boxes', showTriggerZone: true, gif: true }
    const rule = NcRuleInputSchema.parse({ ...out.rule, media: older })
    const result = await saveRule(withWrites(ctx), { rule }, undefined)
    if (result.status !== 'dry-run') throw new Error(JSON.stringify(result))
    expect(JSON.stringify(result)).toContain('"media":{"image":"clean","gif":true}')
  })
})
