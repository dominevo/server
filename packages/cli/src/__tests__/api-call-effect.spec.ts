import { describe, expect, it } from 'vitest'
import type { AuditRecord, HubClient } from '@dominevo/develop'
import { EFFECT_PATHS, describeEffect } from '../mcp/api-call-effect.js'
import { apiCall } from '../mcp/api-tools.js'
import type { McpContext } from '../mcp/context.js'
import { createPublicGate } from '../mcp/public-gate.js'
import { dryRunOf, gatedHub, writes } from './configure-fixtures.js'

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0)

interface Effected {
  readonly ctx: McpContext
  readonly calls: ReturnType<typeof gatedHub>['calls']
  readonly audit: AuditRecord[]
}

function hub(answers: { readonly [path: string]: unknown }): Effected {
  const base = gatedHub(answers)
  const audit: AuditRecord[] = []
  return {
    calls: base.calls,
    audit,
    ctx: {
      ...base.ctx,
      now: () => NOW,
      gate: createPublicGate((r) => audit.push(r)),
    },
  }
}

async function clientOf(h: Effected): Promise<HubClient> {
  const out = await h.ctx.hub()
  if (!out.ok) throw new Error('no hub')
  return out.connection.client
}

async function effectOf(h: Effected, path: string, input: unknown): Promise<string> {
  const dry = dryRunOf(await apiCall(h.ctx, { path, input }, undefined))
  expect(writes(h.calls)).toEqual([])
  const describe = dry.describe
  if (typeof describe !== 'object' || describe === null || !('effect' in describe)) {
    throw new Error(`no effect in the preview: ${JSON.stringify(describe)}`)
  }
  return String(describe.effect)
}

const CAMERA = { name: 'Garage', location: 'Home', alias: 'g', tags: ['outdoor', 'night'] }
const RULES = {
  rules: [
    { name: 'Night watch', conditions: { cameraTags: ['night'] }, tags: ['night'] },
    { name: 'Daytime', conditions: { cameraTags: ['outdoor-day'] } },
  ],
}

describe('the plain-words preview of a silencer or scope-shifter', () => {
  it('a mute says the camera will send NO notifications until unmuted', async () => {
    const h = hub({ 'deviceManager.getDevice': CAMERA })
    expect(
      await effectOf(h, 'notificationRules.setDeviceMuted', { deviceId: 5, muted: true }),
    ).toBe('camera "Garage" will send NO notifications until unmuted')
  })

  it('a snooze names its end time, and says EVERYONE when global', async () => {
    const h = hub({ 'deviceManager.getDevice': CAMERA })
    const end = new Date(NOW + 30 * 60_000).toISOString()
    expect(
      await effectOf(h, 'notificationRules.createSnooze', {
        snooze: { scope: 'all', durationMinutes: 30 },
      }),
    ).toBe(`ALL notifications snoozed until ${end}`)
    expect(
      await effectOf(h, 'notificationRules.createSnooze', {
        snooze: { scope: 'device', deviceId: 5, durationMinutes: 30, global: true },
      }),
    ).toBe(`camera "Garage" notifications snoozed until ${end} for EVERYONE`)
  })

  it('disabling a rule or an automation says it stops', async () => {
    const h = hub({
      'notificationRules.getRule': { rule: { name: 'Night watch' } },
      'deviceManager.getDevice': { name: 'Porch lights' },
    })
    expect(
      await effectOf(h, 'notificationRules.setRuleEnabled', { ruleId: 'r1', enabled: false }),
    ).toBe('rule "Night watch" stops firing')
    expect(await effectOf(h, 'automationControl.disable', { deviceId: 9 })).toBe(
      'automation "Porch lights" stops running',
    )
  })

  it('do-not-disturb ON says no notifications', async () => {
    const h = hub({ 'deviceManager.getDevice': { name: 'Hall' } })
    expect(await effectOf(h, 'doNotDisturb.setEnabled', { deviceId: 2, enabled: true })).toBe(
      'do-not-disturb ON: no notifications ("Hall")',
    )
  })

  it('removing a tag names the camera, the tag and the rules that select on it', async () => {
    const h = hub({ 'deviceManager.getDevice': CAMERA, 'notificationRules.listRules': RULES })
    expect(await effectOf(h, 'deviceManager.setTags', { deviceId: 5, tags: ['outdoor'] })).toBe(
      'camera "Garage" loses tag night; rules that select on night: Night watch',
    )
  })

  it('a tag nothing selects on says none; an unreadable rule list says unknown, not none', async () => {
    const none = hub({
      'deviceManager.getDevice': CAMERA,
      'notificationRules.listRules': { rules: [] },
    })
    expect(
      await effectOf(none, 'deviceManager.setTags', { deviceId: 5, tags: ['outdoor'] }),
    ).toContain('rules that select on night: none')
    const unknown = hub({
      'deviceManager.getDevice': CAMERA,
      'notificationRules.listRules': new Error('hub busy'),
    })
    const text = await effectOf(unknown, 'deviceManager.setTags', {
      deviceId: 5,
      tags: ['outdoor'],
    })
    expect(text).toContain('rules that select on night: unknown')
    expect(text).toContain('hub busy')
  })

  it('a rename says it applies to every owner and warns about a merge', async () => {
    const h = hub({ 'tags.listTags': [{ name: 'night' }, { name: 'evening' }] })
    expect(await effectOf(h, 'tags.rename', { from: 'evening', to: 'night' })).toBe(
      'tag evening is renamed to night on EVERY owner (devices and rules); night already exists, so the two merge',
    )
  })

  it('moving the home location states the new coordinates and the old ones', async () => {
    const h = hub({
      'places.list': [{ id: 'p1', name: 'Home', latitude: 45.1, longitude: 9.2 }],
    })
    expect(
      await effectOf(h, 'places.upsert', { name: 'Home', latitude: 40.5, longitude: 8.5 }),
    ).toBe('home location changes to 40.5,8.5 (was 45.1,9.2)')
  })

  it('a device location change names the old and the new location', async () => {
    const h = hub({ 'deviceManager.getDevice': CAMERA })
    expect(
      await effectOf(h, 'deviceManager.setLocation', { deviceId: 5, location: 'Garden' }),
    ).toBe('device "Garage" moves from location Home to location "Garden"')
  })

  it('says the state could not be read, never a bland "will call X"', async () => {
    const h = hub({ 'deviceManager.getDevice': new Error('offline') })
    const text = await effectOf(h, 'notificationRules.setDeviceMuted', {
      deviceId: 5,
      muted: true,
    })
    expect(text).toContain('will send NO notifications until unmuted')
    expect(text).toContain('its current state could not be read')
    expect(text).toContain('offline')
  })

  it('an executed silencer leaves its effect in the audit sink', async () => {
    const h = hub({
      'deviceManager.getDevice': CAMERA,
      'notificationRules.setDeviceMuted': { ok: true },
    })
    const input = { deviceId: 5, muted: true }
    const token = dryRunOf(
      await apiCall(h.ctx, { path: 'notificationRules.setDeviceMuted', input }, undefined),
    ).token
    await apiCall(h.ctx, { path: 'notificationRules.setDeviceMuted', input }, token)
    expect(writes(h.calls)).toHaveLength(1)
    expect(h.audit.map((r) => r.detail)).toContain(
      'effect now: camera "Garage" will send NO notifications until unmuted',
    )
  })
})

describe('every variant of a silencer or scope-shifter input', () => {
  const TAGS = [
    { id: 't1', name: 'night' },
    { id: 't2', name: 'outdoor' },
  ]
  const answers = {
    'deviceManager.getDevice': CAMERA,
    'notificationRules.getRule': { rule: { name: 'Night watch' } },
    'notificationRules.listRules': RULES,
    'notificationRules.listRuleTags': {
      rules: [{ kind: 'event', ruleId: 'r1', tags: ['night'] }],
    },
    'tags.listTags': TAGS,
    'places.list': [],
  }

  const VARIANTS: { readonly [path: string]: readonly unknown[] } = {
    'notificationRules.setDeviceMuted': [
      { deviceId: 5, muted: true },
      { deviceId: 5, muted: false },
    ],
    'notificationRules.createSnooze': [
      { snooze: { scope: 'all', durationMinutes: 5 } },
      { snooze: { scope: 'device', deviceId: 5, durationMinutes: 5 } },
      { snooze: { scope: 'rule', ruleId: 'r1', durationMinutes: 5 } },
    ],
    'notificationRules.cancelSnooze': [{ snoozeId: 's1' }],
    'notificationRules.setRuleEnabled': [
      { ruleId: 'r1', enabled: true },
      { ruleId: 'r1', enabled: false },
    ],
    'notificationRules.setRuleTags': [
      { kind: 'event', ruleId: 'r1', tags: ['night'] },
      { kind: 'event', ruleId: 'r1', tags: [], tagIds: ['t2'] },
    ],
    'automationControl.enable': [{ deviceId: 5 }],
    'automationControl.disable': [{ deviceId: 5 }],
    'doNotDisturb.setEnabled': [
      { deviceId: 5, enabled: true },
      { deviceId: 5, enabled: false },
    ],
    'deviceManager.setTags': [
      { deviceId: 5, tags: ['night'] },
      { deviceId: 5, tagIds: ['t1'] },
      { deviceId: 5, tags: ['x'], tagIds: ['t2'] },
      { deviceId: 5 },
    ],
    'deviceManager.setLocation': [
      { deviceId: 5, location: 'Garden' },
      { deviceId: 5, location: null },
      { deviceId: 5, locationId: 'loc-1' },
      { deviceId: 5, locationId: null },
      { deviceId: 5, location: null, locationId: 'loc-1' },
      { deviceId: 5 },
    ],
    'deviceManager.setAlias': [{ deviceId: 5, alias: 'g' }],
    'tags.rename': [{ from: 'a', to: 'b' }],
    'tags.updateTag': [
      { id: 't1', patch: { name: 'late' } },
      { id: 't1', patch: { color: 'red' } },
    ],
    'places.upsert': [{ name: 'Home', latitude: 1, longitude: 2 }],
    'accessories.setChildHidden': [
      { deviceId: 5, childDeviceId: 6, hidden: true },
      { deviceId: 5, childDeviceId: 6, hidden: false },
    ],
  }

  it('lists a variant set for every path that must have an effect', () => {
    expect(Object.keys(VARIANTS).toSorted()).toEqual([...EFFECT_PATHS].toSorted())
  })

  it.each(
    EFFECT_PATHS.flatMap((p) => (VARIANTS[p] ?? []).map((v) => [p, v] as const)),
  )('%s %j always yields an effect', async (path, input) => {
    const h = hub(answers)
    const effect = await describeEffect({ client: await clientOf(h), now: () => NOW }, path, input)
    expect(effect).not.toBeNull()
    expect(effect?.text.length).toBeGreaterThan(10)
  })

  it('an input it cannot read is stated as unknown, never null', async () => {
    const h = hub(answers)
    const effect = await describeEffect(
      { client: await clientOf(h), now: () => NOW },
      'deviceManager.setLocation',
      { nonsense: true },
    )
    expect(effect?.text).toContain('effect is unknown')
  })

  it('a location id is stated as the target, never as "none"', async () => {
    const h = hub(answers)
    const text = await effectOf(h, 'deviceManager.setLocation', {
      deviceId: 5,
      locationId: 'loc-1',
    })
    expect(text).toContain('location id loc-1')
    expect(text).not.toContain('to none')
    expect(
      await effectOf(h, 'deviceManager.setLocation', { deviceId: 5, locationId: null }),
    ).toContain('no location (cleared)')
  })

  it('tag ids are resolved to names, and said so when they cannot be', async () => {
    const h = hub(answers)
    expect(await effectOf(h, 'deviceManager.setTags', { deviceId: 5, tagIds: ['t2'] })).toBe(
      'camera "Garage" loses tag night; rules that select on night: Night watch',
    )
    const blind = hub({ ...answers, 'tags.listTags': new Error('down') })
    const text = await effectOf(blind, 'deviceManager.setTags', { deviceId: 5, tagIds: ['t2'] })
    expect(text).toContain('tag ids [t2] are not resolved to names')
    expect(
      await effectOf(h, 'notificationRules.setRuleTags', {
        kind: 'event',
        ruleId: 'r1',
        tags: [],
        tagIds: ['t2'],
      }),
    ).toBe('rule "Night watch" loses tag night and gains tag outdoor')
  })

  it('hiding a child device says it is hidden from the UI', async () => {
    const h = hub({
      'deviceManager.getDevice': (i: { deviceId: number }) => ({
        name: i.deviceId === 5 ? 'Hub' : 'Sensor',
      }),
    })
    expect(
      await effectOf(h, 'accessories.setChildHidden', {
        deviceId: 5,
        childDeviceId: 6,
        hidden: true,
      }),
    ).toBe('child device "Sensor" of "Hub" is HIDDEN from the UI (it stays registered)')
  })

  it('the audit holds what the operator saw at the preview and what the execute saw', async () => {
    let name = 'Garage'
    const h = hub({
      'deviceManager.getDevice': () => ({ name }),
      'notificationRules.setDeviceMuted': { ok: true },
    })
    const input = { deviceId: 5, muted: true }
    const path = 'notificationRules.setDeviceMuted'
    const token = dryRunOf(await apiCall(h.ctx, { path, input }, undefined)).token
    name = 'Renamed'
    await apiCall(h.ctx, { path, input }, token)
    const details = h.audit.map((r) => r.detail)
    expect(details).toContain(
      'effect shown: camera "Garage" will send NO notifications until unmuted',
    )
    expect(
      details.some(
        (d) => d.includes('effect now: camera "Renamed"') && d.includes('DIFFERS from the preview'),
      ),
    ).toBe(true)
  })
})

describe('error text never carries a credential', () => {
  const MUTATION = 'tags.setStyle'
  const LEAK = ['rtsp://admin', ':hunter2', '@10.0.0.5/x'].join('')

  it('redacts a query that fails', async () => {
    const { ctx } = gatedHub({ 'actions.list': new Error(`upstream said ${LEAK}`) })
    const out = JSON.stringify(await apiCall(ctx, { path: 'actions.list', input: {} }, undefined))
    expect(out).toContain('failed')
    expect(out).not.toContain('hunter2')
  })

  it('redacts a mutation that fails, in the result and in the audit trail', async () => {
    const h = hub({ [MUTATION]: new Error(`hub refused ${LEAK}`) })
    const input = { name: 'doors', style: 'bold' }
    const token = dryRunOf(await apiCall(h.ctx, { path: MUTATION, input }, undefined)).token
    const out = JSON.stringify(await apiCall(h.ctx, { path: MUTATION, input }, token))
    expect(out).toContain('failed')
    expect(out).not.toContain('hunter2')
    expect(JSON.stringify(h.audit)).not.toContain('hunter2')
  })

  it('keeps a credential out of the audit line of a refused call', async () => {
    const h = hub({})
    await apiCall(h.ctx, { path: 'tags.setStyle', input: { name: LEAK } }, undefined)
    expect(h.audit.length).toBeGreaterThan(0)
    expect(JSON.stringify(h.audit)).not.toContain('hunter2')
  })
})
