/**
 * The two interviews and their gated saves. The fake hub answers the reads the
 * interview makes; the writes are asserted on the recorded calls.
 */
import { ruleKindOf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { automationQuestionnaire, saveAutomation } from '../mcp/configure-automations.js'
import { ncRuleQuestionnaire, saveRule } from '../mcp/configure-nc-rules.js'
import { notificationTargetAnswers } from './configure-fixtures.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'
import { callJson, connectPublic, fakeHub as fakeOnboardingHub } from './onboarding-fixtures.js'

const ZONE_ID = '11111111-1111-4111-8111-111111111111'

const hubReads = {
  'deviceManager.listAll': [
    { id: 7, name: 'Driveway' },
    { id: 8, name: 'Garden' },
  ],
  'zones.listZones': [{ id: ZONE_ID, name: 'Gate', kind: 'polygon' }],
  'deviceManager.getWireableFields': {
    caps: [
      {
        cap: 'pet-feeder',
        fields: [{ path: 'bowlFood', kind: 'number', quantity: 'mass' }],
      },
    ],
  },
  'deviceManager.getBindings': { entries: [{ capName: 'pet-feeder' }] },
  'coreBlocks.list': [],
  'coreBlocks.create': { id: 'blk-1' },
  ...notificationTargetAnswers([
    {
      id: 'tg-1',
      name: 'Phone',
      kind: 'ntfy',
      enabled: true,
      config: { chatId: 'SECRET-CHAT' },
    },
  ]),
}

describe('configure_automation_questionnaire', () => {
  it('asks for the trigger first, then only what is missing', async () => {
    const { ctx } = fakeHub(hubReads)
    const first = await automationQuestionnaire(ctx, {})
    expect(first).toMatchObject({
      status: 'need-answers',
      questions: [{ field: 'trigger.kind' }],
    })

    const second = await automationQuestionnaire(ctx, {
      trigger: {
        kind: 'detection',
        cameras: [7],
        classes: ['person'],
        zones: [],
      },
    })
    if (second.status !== 'need-answers') throw new Error('expected need-answers')
    expect(second.questions.map((q) => q.field)).toEqual(['conditions', 'actions', 'name'])
  })

  it('offers the hub cameras and refuses a camera that does not exist', async () => {
    const { ctx } = fakeHub(hubReads)
    const ask = await automationQuestionnaire(ctx, {
      trigger: { kind: 'detection' },
    })
    if (ask.status !== 'need-answers') throw new Error('expected need-answers')
    expect(ask.questions[0]?.choices).toEqual([
      { value: 7, label: 'Driveway' },
      { value: 8, label: 'Garden' },
    ])
    const bad = await automationQuestionnaire(ctx, {
      trigger: { kind: 'detection', cameras: [99], classes: ['person'] },
    })
    expect(bad).toMatchObject({
      status: 'need-answers',
      problems: [{ field: 'trigger.cameras' }],
    })
  })

  it('resolves a zone by name to its id', async () => {
    const { ctx } = fakeHub(hubReads)
    const ready = await automationQuestionnaire(ctx, {
      name: 'Gate alert',
      trigger: {
        kind: 'detection',
        cameras: [7],
        classes: ['person'],
        zones: ['gate'],
      },
      conditions: [],
      actions: [{ kind: 'wait', seconds: 1 }],
    })
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.when).toMatchObject({
      kind: 'detection',
      zones: [ZONE_ID],
      subjects: [{ macro: 'person' }],
    })
  })

  it('stamps a bare quantity number with its base unit and says so', async () => {
    const { ctx } = fakeHub(hubReads)
    const ready = await automationQuestionnaire(ctx, {
      name: 'Feed',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [
        {
          deviceId: 201,
          cap: 'pet-feeder',
          fieldPath: 'bowlFood',
          operator: 'lt',
          value: 0.05,
        },
      ],
      actions: [
        {
          kind: 'command',
          deviceId: 201,
          actionId: 'petFeeder.feed',
          args: { grams: 30 },
        },
      ],
    })
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.when).toMatchObject({
      kind: 'all',
      children: [{ kind: 'schedule' }, { kind: 'device-is', value: 0.05, unit: 'kg' }],
    })
    expect(ready.quantities).toContainEqual(expect.objectContaining({ value: 0.05, unit: 'kg' }))
  })

  it('writes the target shape: a deviceId list becomes target.devices, a domain target passes through', async () => {
    const { ctx } = fakeHub(hubReads)
    const ready = await automationQuestionnaire(ctx, {
      name: 'Feed everyone',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [
        { kind: 'command', deviceId: [7, 9], actionId: 'petFeeder.feed', args: { grams: 30 } },
        {
          kind: 'command',
          target: { kind: 'domain', areaId: 'kitchen' },
          actionId: 'petFeeder.feed',
        },
      ],
    })
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.actions[0]).toMatchObject({ target: { kind: 'devices', ids: [7, 9] } })
    expect(ready.recipe.actions[0]).not.toHaveProperty('deviceId')
    expect(ready.recipe.actions[1]).toMatchObject({
      target: { kind: 'domain', areaId: 'kitchen' },
      actionId: 'petFeeder.feed',
    })
  })

  it('refuses a step whose device does not offer the vocabulary action, naming it', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await automationQuestionnaire(ctx, {
      name: 'Open it',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [{ kind: 'command', deviceId: 7, actionId: 'cover.open' }],
    })
    expect(out.status).toBe('need-answers')
    if (out.status !== 'need-answers') return
    expect(out.problems[0]?.problem).toMatch(/device 7 does not offer "cover\.open"/)
  })

  it('refuses a unit of another dimension with the reason', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await automationQuestionnaire(ctx, {
      name: 'Feed',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [
        {
          deviceId: 201,
          cap: 'pet-feeder',
          fieldPath: 'bowlFood',
          operator: 'lt',
          value: { value: 3, unit: 'm' },
        },
      ],
      actions: [{ kind: 'wait', seconds: 1 }],
    })
    expect(out).toMatchObject({ status: 'need-answers' })
    expect(JSON.stringify(out)).toMatch(/cross-dimension/)
  })

  it('takes the steps the editor takes: an hour-long wait, set, stop and a step allowed to fail', async () => {
    const { ctx } = fakeHub(hubReads)
    const ready = await automationQuestionnaire(ctx, {
      name: 'Feed, unless told not to',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [
        { kind: 'set', vars: { grams: 30 } },
        { kind: 'command', deviceId: 7, actionId: 'petFeeder.feed', continueOnError: true },
        { kind: 'wait', seconds: 3600 },
        { kind: 'stop', reason: 'fed', outcome: 'ok' },
      ],
    })
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.actions).toEqual([
      { kind: 'set', vars: { grams: 30 } },
      {
        kind: 'command',
        target: { kind: 'devices', ids: [7] },
        actionId: 'petFeeder.feed',
        continueOnError: true,
      },
      { kind: 'wait', seconds: 3600 },
      { kind: 'stop', reason: 'fed', outcome: 'ok' },
    ])
    expect(ready.summary.join('\n')).toMatch(/set grams/)
    expect(ready.summary.join('\n')).toMatch(/stop the run \(ok\): fed/)
    expect(ready.summary.join('\n')).toMatch(/continue if it fails/)
  })

  it('takes a turn-on with its turn-off time, and refuses one on an action that has no way back', async () => {
    const reads = {
      ...hubReads,
      'deviceManager.getBindings': { entries: [{ capName: 'switch' }] },
    }
    const answers = (actionId: string) => ({
      name: 'Light for five minutes',
      trigger: { kind: 'schedule' as const, time: '07:30' },
      conditions: [],
      actions: [{ kind: 'command' as const, deviceId: 7, actionId, onFor: { seconds: 300 } }],
    })
    const ready = await automationQuestionnaire(fakeHub(reads).ctx, answers('switch.on'))
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.actions[0]).toMatchObject({
      actionId: 'switch.on',
      onFor: { seconds: 300 },
    })
    expect(ready.summary.join('\n')).toMatch(/off after 300 seconds/)
    const refused = await automationQuestionnaire(fakeHub(reads).ctx, answers('switch.off'))
    expect(refused.status).toBe('need-answers')
  })

  it('refuses "off when the source ends" on a trigger that never ends', async () => {
    const reads = {
      ...hubReads,
      'deviceManager.getBindings': { entries: [{ capName: 'switch' }] },
    }
    const refused = await automationQuestionnaire(fakeHub(reads).ctx, {
      name: 'Light until the clock ends',
      trigger: { kind: 'schedule' as const, time: '07:30' },
      conditions: [],
      actions: [
        {
          kind: 'command' as const,
          deviceId: 7,
          actionId: 'switch.on',
          onFor: { seconds: 5, whenSourceEnds: true },
        },
      ],
    })
    expect(refused.status).not.toBe('ready')
    expect(JSON.stringify(refused)).toContain('becomes true or false')
  })

  it("takes a wait for a condition, with the editor's six-hour ceiling", async () => {
    const { ctx } = fakeHub(hubReads)
    const until = {
      kind: 'wait-until' as const,
      when: {
        kind: 'device-is' as const,
        deviceId: 7,
        cap: 'pet-feeder',
        fieldPath: 'bowlFood',
        operator: 'gt' as const,
        value: 0,
      },
      timeoutS: 600,
      onTimeout: 'stop' as const,
    }
    const ready = await automationQuestionnaire(ctx, {
      name: 'Feed, then check',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [until],
    })
    if (ready.status !== 'ready') throw new Error(JSON.stringify(ready))
    expect(ready.recipe.actions).toEqual([until])
    expect(ready.summary.join('\n')).toMatch(
      /wait until a condition is true, at most 600s \(else stop/,
    )
    const over = await automationQuestionnaire(ctx, {
      name: 'Too long',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [{ ...until, timeoutS: 21601 }],
    })
    expect(JSON.stringify(over)).toMatch(/at most six hours/)
  })

  it('refuses a wait over the shared ceiling with the shared sentence', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await automationQuestionnaire(ctx, {
      name: 'Too long',
      trigger: { kind: 'schedule', time: '07:30' },
      conditions: [],
      actions: [{ kind: 'wait', seconds: 3601 }],
    })
    expect(JSON.stringify(out)).toMatch(/a wait is at most one hour/)
  })
})

describe('configure_automation_save', () => {
  const recipe = {
    when: { kind: 'schedule' as const, cron: '30 7 * * *' },
    actions: [{ kind: 'wait' as const, seconds: 1 }],
  }

  it('previews without writing, then creates the block with the confirm token', async () => {
    const { ctx, calls } = fakeHub(hubReads)
    const writable = withWrites(ctx)
    const preview = await saveAutomation(
      writable,
      { name: 'Morning', recipe, enabled: true },
      undefined,
    )
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(calls.some((c) => c.path === 'coreBlocks.create')).toBe(false)

    const done = await saveAutomation(
      writable,
      { name: 'Morning', recipe, enabled: true },
      preview.confirm_token,
    )
    expect(done.status).toBe('executed')
    const create = calls.find((c) => c.path === 'coreBlocks.create')
    expect(create?.input).toMatchObject({
      block: { name: 'Morning', enabled: true },
    })
  })

  describe('device templates in step text', () => {
    const textRecipe = (message: string) => ({
      when: { kind: 'schedule' as const, cron: '30 7 * * *' },
      actions: [
        {
          kind: 'command' as const,
          target: { kind: 'devices' as const, ids: [7] },
          actionId: 'petFeeder.feed',
          args: { message },
        },
      ],
    })

    it('vets a templated argument before offering the save, and passes a valid one', async () => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': { results: [{ ok: true, aliases: [] }] },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        {
          name: 'Door',
          recipe: textRecipe('Door is {{ door.state }} {{ vars.who }}'),
          enabled: true,
        },
        undefined,
      )
      expect(out.status).toBe('dry-run')
      const check = calls.find((c) => c.path === 'deviceManager.checkDeviceTemplates')
      expect(check?.input).toEqual({ templates: ['Door is {{ door.state }} ·'] })
    })

    it('prints the hub refusal with its reason and offers no save', async () => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': {
          results: [{ ok: false, refusal: { reason: 'syntax', message: 'unexpected }}' } }],
        },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Door', recipe: textRecipe('{{ door.state'), enabled: true },
        undefined,
      )
      expect(JSON.stringify(out)).toMatch(/refused \(syntax\): unexpected/)
      expect(calls.some((c) => c.path === 'coreBlocks.create')).toBe(false)
    })

    it('does not ask the hub when no step text carries a device template', async () => {
      const { ctx, calls } = fakeHub(hubReads)
      await saveAutomation(
        withWrites(ctx),
        { name: 'Door', recipe: textRecipe('plain {{ vars.who }}'), enabled: true },
        undefined,
      )
      expect(calls.some((c) => c.path === 'deviceManager.checkDeviceTemplates')).toBe(false)
    })

    it('a bare {{name}} is template markup at run time, so it is vetted (only {{vars.x}} is a held slot)', async () => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': { results: [{ ok: true, aliases: [] }] },
      })
      await saveAutomation(
        withWrites(ctx),
        { name: 'Door', recipe: textRecipe('hi {{who}} {{vars.x}}'), enabled: true },
        undefined,
      )
      expect(calls.find((c) => c.path === 'deviceManager.checkDeviceTemplates')?.input).toEqual({
        templates: ['hi {{who}} ·'],
      })
    })

    it('refuses when the hub cannot be asked', async () => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': new Error('hub unreachable'),
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Door', recipe: textRecipe('{{ door.state }}'), enabled: true },
        undefined,
      )
      expect(JSON.stringify(out)).toMatch(/could not vet the device templates: .*hub unreachable/)
      expect(JSON.stringify(out)).not.toContain('confirm_token')
      expect(calls.some((c) => c.path === 'coreBlocks.create')).toBe(false)
    })

    it('refuses when the hub answers fewer verdicts than templates', async () => {
      const { ctx } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': { results: [] },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Door', recipe: textRecipe('{{ door.state }}'), enabled: true },
        undefined,
      )
      expect(JSON.stringify(out)).toMatch(/0 verdict\(s\) for 1 template/)
    })

    it('vets more than 64 templates in several calls and stops at the first refusal', async () => {
      const many = {
        when: { kind: 'schedule' as const, cron: '30 7 * * *' },
        actions: Array.from({ length: 70 }, (_, i) => ({
          kind: 'command' as const,
          target: { kind: 'devices' as const, ids: [7] },
          actionId: 'petFeeder.feed',
          args: { message: `{{ door${i}.state }}` },
        })),
      }
      const sizes: number[] = []
      const { ctx } = fakeHub({
        ...hubReads,
        'deviceManager.checkDeviceTemplates': (input: { templates: string[] }) => {
          sizes.push(input.templates.length)
          return { results: input.templates.map(() => ({ ok: true, aliases: [] })) }
        },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Many', recipe: many, enabled: true },
        undefined,
      )
      expect(sizes).toEqual([64, 6])
      expect(out.status).toBe('dry-run')
    })
  })

  describe('a time window the site cannot place', () => {
    const sunset = {
      when: { kind: 'schedule' as const, cron: '30 7 * * *' },
      actions: [
        {
          kind: 'wait' as const,
          seconds: 1,
          if: {
            kind: 'time-is' as const,
            between: {
              from: { kind: 'sun' as const, event: 'sunset' as const, offsetMin: 0 },
              to: { kind: 'clock' as const, hh: 23, mm: 0 },
            },
          },
        },
      ],
    }

    it('refuses a sun window when the site has no location, naming the step', async () => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'system.getSiteLocation': { location: null, timeZone: 'Europe/Rome' },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Evening', recipe: sunset, enabled: true },
        undefined,
      )
      expect(out).not.toHaveProperty('confirm_token')
      expect(JSON.stringify(out)).toMatch(/actions\.0\.if\.between\.from/)
      expect(calls.some((c) => c.path === 'coreBlocks.create')).toBe(false)
    })

    it('refuses a sun window inside a branch of a choose, naming the branch', async () => {
      const { ctx } = fakeHub({
        ...hubReads,
        'system.getSiteLocation': { location: null, timeZone: 'Europe/Rome' },
      })
      const branched = {
        when: sunset.when,
        actions: [
          {
            kind: 'choose' as const,
            branches: [
              { if: sunset.actions[0].if, steps: [{ kind: 'wait' as const, seconds: 1 }] },
            ],
          },
        ],
      }
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Evening', recipe: branched, enabled: true },
        undefined,
      )
      expect(out).not.toHaveProperty('confirm_token')
      expect(JSON.stringify(out)).toMatch(/actions\.0\.branches\.0\.if\.between\.from/)
    })

    it('offers the save once the site has a location', async () => {
      const { ctx } = fakeHub({
        ...hubReads,
        'system.getSiteLocation': {
          location: { latitude: 45.07, longitude: 7.69 },
          timeZone: 'Europe/Rome',
        },
      })
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Evening', recipe: sunset, enabled: true },
        undefined,
      )
      expect(out).toHaveProperty('confirm_token')
    })

    it('refuses when the site cannot be read, and does not ask for a recipe with no time window', async () => {
      const { ctx, calls } = fakeHub(hubReads)
      const out = await saveAutomation(
        withWrites(ctx),
        { name: 'Evening', recipe: sunset, enabled: true },
        undefined,
      )
      expect(JSON.stringify(out)).toMatch(/could not read the site/)
      calls.length = 0
      const plain = await saveAutomation(
        withWrites(ctx),
        { name: 'Morning', recipe, enabled: true },
        undefined,
      )
      expect(plain).toHaveProperty('confirm_token')
      expect(calls.some((c) => c.path === 'system.getSiteLocation')).toBe(false)
    })
  })

  it('a code step that seems to use a lost name is offered with a warning', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await saveAutomation(
      withWrites(ctx),
      {
        name: 'Lamp',
        recipe: { ...recipe, actions: [{ kind: 'code', code: "await readField(7, 'a', 'b')" }] },
        enabled: true,
      },
      undefined,
    )
    expect(out).toHaveProperty('confirm_token')
    expect(JSON.stringify(out)).toMatch(/step 1 \(code\) seems to use readField/)
  })

  it('refuses a name that already exists', async () => {
    const { ctx } = fakeHub({
      ...hubReads,
      'coreBlocks.list': [{ id: 'b', name: 'Morning' }],
    })
    const out = await saveAutomation(
      withWrites(ctx),
      { name: 'Morning', recipe, enabled: true },
      undefined,
    )
    expect(JSON.stringify(out)).toMatch(/already exists/)
  })

  it('refuses a non-admin session', async () => {
    const { ctx } = fakeHub(hubReads, 'protected')
    const out = await saveAutomation(
      withWrites(ctx),
      { name: 'x', recipe, enabled: true },
      undefined,
    )
    expect(out).toMatchObject({ status: 'refused' })
  })
})

describe('configure_notification_rule_questionnaire', () => {
  it('asks the open questions with hub choices, never leaking a target config', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, { cameras: [7] })
    if (out.status !== 'need-answers') throw new Error('expected need-answers')
    expect(out.questions.map((q) => q.field)).toEqual(
      expect.arrayContaining(['delivery', 'classes', 'zones', 'quietHours', 'targets', 'name']),
    )
    expect(JSON.stringify(out)).not.toContain('SECRET-CHAT')
  })

  it('builds a rule with quiet hours as an inverted schedule and zone ids', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, {
      name: 'Gate person',
      delivery: 'immediate',
      cameras: [7],
      classes: ['person'],
      zones: ['Gate'],
      quietHours: { from: '22:00', to: '06:00' },
      targets: ['Phone'],
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.conditions).toMatchObject({
      devices: [7],
      classes: ['person'],
      zones: { ids: [ZONE_ID] },
    })
    expect(out.rule.schedule).toMatchObject({
      invert: true,
      windows: [{ startMinute: 1320, endMinute: 360 }],
    })
    expect(out.rule.targets).toEqual([{ targetId: 'tg-1' }])
  })

  it('answers is optional, and the first question is detections vs system alerts', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx)
    if (out.status !== 'need-answers') throw new Error('expected need-answers')
    expect(out.questions.map((q) => q.field)).toEqual(['type'])
    expect(out.questions[0]?.choices?.map((c) => c.value)).toEqual(['detection', 'system'])
  })

  it('the tool takes no arguments at all', async () => {
    const { ctx } = fakeOnboardingHub(hubReads)
    const out = await callJson(
      await connectPublic(ctx),
      'configure_notification_rule_questionnaire',
      {},
    )
    expect(out).toMatchObject({ status: 'need-answers', questions: [{ field: 'type' }] })
  })

  it('drafts a SYSTEM-alert rule that the notifications step counts as an administrator alert', async () => {
    const { ctx } = fakeHub(hubReads)
    const open = await ncRuleQuestionnaire(ctx, { type: 'system' })
    if (open.status !== 'need-answers') throw new Error('expected need-answers')
    expect(open.questions.map((q) => q.field)).toEqual(
      expect.arrayContaining(['systemEvents', 'targets', 'name']),
    )
    expect(open.questions.map((q) => q.field)).not.toContain('cameras')

    const out = await ncRuleQuestionnaire(ctx, {
      type: 'system',
      name: 'Node down',
      systemEvents: ['node-offline', 'storage-location-low'],
      recovery: 'no' as const,
      targets: ['Phone'],
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.delivery).toBe('system-event')
    expect(out.rule.conditions.systemEvent?.kinds).toEqual(['node-offline', 'storage-location-low'])
    expect(ruleKindOf({ delivery: out.rule.delivery, conditions: out.rule.conditions })).toBe(
      'system',
    )
    expect(out.rule.targets).toEqual([{ targetId: 'tg-1' }])
  })

  it('refuses an event kind that is not a system event', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, {
      type: 'system',
      name: 'n',
      systemEvents: ['alarm-triggered', 'no-such-kind'],
      targets: ['tg-1'],
    })
    if (out.status !== 'need-answers') throw new Error('expected need-answers')
    expect(out.problems.map((p) => p.field)).toEqual(['systemEvents'])
  })

  it('treats quietHours null as answered (none)', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await ncRuleQuestionnaire(ctx, {
      name: 'n',
      delivery: 'track-end',
      cameras: [],
      classes: ['person'],
      zones: [],
      quietHours: null,
      targets: ['tg-1'],
    })
    if (out.status !== 'ready') throw new Error(JSON.stringify(out))
    expect(out.rule.schedule).toBeUndefined()
  })
})

describe('configure_notification_rule_save', () => {
  const ruleBase = {
    name: 'Gate person',
    enabled: true,
    delivery: 'immediate' as const,
    conditions: { classes: ['person'], source: 'pipeline' as const },
    targets: [{ targetId: 'tg-1' }],
    media: { image: 'crop' as const },
    throttle: { cooldownSec: 60, scope: 'rule-device' as const },
    priority: 3,
  }

  it('creates through createRule', async () => {
    const { ctx, calls } = fakeHub({
      ...hubReads,
      'notificationRules.createRule': { id: 'r1' },
    })
    const writable = withWrites(ctx)
    const preview = await saveRule(writable, { rule: ruleBase }, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await saveRule(writable, { rule: ruleBase }, preview.confirm_token)
    expect(calls.find((c) => c.path === 'notificationRules.createRule')?.input).toMatchObject({
      rule: { name: 'Gate person' },
    })
  })

  it('an update sends the FULL conditions: stored keys the interview does not author survive', async () => {
    const stored = {
      id: 'r1',
      name: 'old',
      conditions: {
        classes: ['dog'],
        labelEquals: ['Anna'],
        classesExclude: ['cat'],
        minConfidence: 0.9,
      },
      schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
    }
    const { ctx, calls } = fakeHub({
      ...hubReads,
      // The envelope the cap answers with, not the bare rule.
      'notificationRules.getRule': { rule: stored },
      'notificationRules.updateRule': { id: 'r1' },
    })
    const writable = withWrites(ctx)
    const preview = await saveRule(writable, { rule: ruleBase, ruleId: 'r1' }, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await saveRule(writable, { rule: ruleBase, ruleId: 'r1' }, preview.confirm_token)
    const sent = calls.find((c) => c.path === 'notificationRules.updateRule')?.input
    expect(sent).toMatchObject({
      ruleId: 'r1',
      patch: {
        conditions: {
          classes: ['person'],
          labelEquals: ['Anna'],
          classesExclude: ['cat'],
        },
      },
    })
    // Not named: the quiet hours stay.
    expect(sent).not.toHaveProperty('clear')
    expect(sent).not.toHaveProperty('patch.schedule')
    expect(preview.dryRun).toMatchObject({
      before: { schedule: 'notifies only from 00:00 to 01:00 (Mon)' },
      after: { schedule: 'notifies only from 00:00 to 01:00 (Mon)' },
      clears: [],
    })
  })

  it('takes the schedule and the opening choice off only when told to', async () => {
    const stored = {
      id: 'r1',
      name: 'old',
      conditions: {},
      opensOn: 'live',
      schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
    }
    const { ctx, calls } = fakeHub({
      ...hubReads,
      'notificationRules.getRule': { rule: stored },
      'notificationRules.updateRule': { id: 'r1' },
    })
    const writable = withWrites(ctx)
    const args = { rule: ruleBase, ruleId: 'r1', clear: ['schedule', 'opensOn'] as const }
    const preview = await saveRule(writable, args, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(preview.dryRun).toMatchObject({
      before: { opensOn: 'live' },
      after: { schedule: 'always active', opensOn: 'first attachment' },
      clears: ['schedule', 'opensOn'],
    })
    await saveRule(writable, args, preview.confirm_token)
    expect(calls.find((c) => c.path === 'notificationRules.updateRule')?.input).toMatchObject({
      clear: ['schedule', 'opensOn'],
    })
  })

  it('refuses to clear on a create, or what the same call sets', async () => {
    const { ctx } = fakeHub({ ...hubReads, 'notificationRules.getRule': { rule: { id: 'r1' } } })
    const create = await saveRule(
      withWrites(ctx),
      { rule: ruleBase, clear: ['opensOn'] },
      undefined,
    )
    expect(JSON.stringify(create)).toMatch(/nothing to clear/)
    const both = await saveRule(
      withWrites(ctx),
      { rule: { ...ruleBase, opensOn: 'live' }, ruleId: 'r1', clear: ['opensOn'] },
      undefined,
    )
    expect(JSON.stringify(both)).toMatch(/both set and cleared: opensOn/)
  })

  it('the create preview says what the notification opens on, for the rule and one target', async () => {
    const { ctx } = fakeHub(hubReads)
    const rule = {
      ...ruleBase,
      opensOn: 'live' as const,
      targetOverrides: { 'tg-1': { opensOn: null } },
    }
    const preview = await saveRule(withWrites(ctx), { rule }, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(preview.dryRun).toMatchObject({
      opensOn: 'live',
      targetOverrides: { 'tg-1': { opensOn: null } },
    })
  })

  it('an update of a rule the hub does not have is refused, and nothing is sent', async () => {
    const { ctx, calls } = fakeHub({ ...hubReads, 'notificationRules.getRule': { rule: null } })
    const out = await saveRule(withWrites(ctx), { rule: ruleBase, ruleId: 'gone' }, undefined)
    expect(JSON.stringify(out)).toMatch(/no rule gone/)
    expect(calls.some((c) => c.path === 'notificationRules.updateRule')).toBe(false)
  })

  describe('what the opened notification shows first', () => {
    const stored = {
      id: 'r1',
      name: 'old',
      conditions: { classes: ['person'] },
      opensOn: 'live',
      targetOverrides: { 'tg-1': { attachment: 'gif', opensOn: 'debug' }, 'tg-2': { priority: 2 } },
    }
    const patchOf = async (rule: typeof ruleBase & Record<string, unknown>): Promise<unknown> => {
      const { ctx, calls } = fakeHub({
        ...hubReads,
        'notificationRules.getRule': { rule: stored },
        'notificationRules.updateRule': { id: 'r1' },
      })
      const writable = withWrites(ctx)
      const preview = await saveRule(writable, { rule, ruleId: 'r1' }, undefined)
      if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
      await saveRule(writable, { rule, ruleId: 'r1' }, preview.confirm_token)
      const sent = calls.find((c) => c.path === 'notificationRules.updateRule')?.input
      if (typeof sent !== 'object' || sent === null || !('patch' in sent)) {
        throw new Error('no update was sent')
      }
      return sent.patch
    }

    it('an update that does not name it leaves the stored choice alone', async () => {
      const patch = await patchOf(ruleBase)
      expect(patch).not.toHaveProperty('opensOn')
      expect(patch).not.toHaveProperty('targetOverrides')
    })

    it('an update that names it sends it', async () => {
      expect(await patchOf({ ...ruleBase, opensOn: 'clip' })).toMatchObject({ opensOn: 'clip' })
    })

    it('an override is merged into the stored map: the patch replaces that map whole', async () => {
      expect(
        await patchOf({ ...ruleBase, targetOverrides: { 'tg-1': { opensOn: null } } }),
      ).toMatchObject({
        targetOverrides: {
          'tg-1': { attachment: 'gif', opensOn: null },
          'tg-2': { priority: 2 },
        },
      })
    })
  })

  it('refuses a rule that names an unknown target', async () => {
    const { ctx } = fakeHub(hubReads)
    const out = await saveRule(
      withWrites(ctx),
      { rule: { ...ruleBase, targets: [{ targetId: 'ghost' }] } },
      undefined,
    )
    expect(JSON.stringify(out)).toMatch(/unknown notification target/)
  })
})
