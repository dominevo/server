import { describe, expect, it } from 'vitest'
import {
  LinkedTriggerParamsSchema,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  linkedTriggerParamsOf,
  linkedTriggerValues,
  migrateLinkedTriggerValues,
} from '../linked-trigger.js'

describe('linkedTriggerParamsOf', () => {
  it('reads back what linkedTriggerValues wrote', () => {
    const values = linkedTriggerValues({
      targetDeviceId: 5767,
      action: 'toggle',
      sources: [
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['1'],
          eventIds: ['PRESS_SHORT'],
        },
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['2'],
          eventIds: ['PRESS_SHORT'],
        },
      ],
    })
    expect(linkedTriggerParamsOf(values)).toEqual({
      targetDeviceId: 5767,
      action: 'toggle',
      capability: 'switch',
      sources: [
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['1'],
          eventIds: ['PRESS_SHORT'],
        },
        {
          kind: 'device-fired',
          deviceId: 12,
          sourceIds: ['2'],
          eventIds: ['PRESS_SHORT'],
        },
      ],
    })
  })

  it('keeps a capability whose name has a dot-free id and a non-default cap', () => {
    const values = linkedTriggerValues({
      targetDeviceId: 1,
      action: 'off',
      capability: 'light',
      sources: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
    })
    expect(linkedTriggerParamsOf(values)?.capability).toBe('light')
    expect(linkedTriggerParamsOf(values)?.action).toBe('off')
  })

  it('carries "on for a time", a state source, a detection source and the time window', () => {
    const params = {
      targetDeviceId: 4,
      action: 'on' as const,
      onForSeconds: 300,
      condition: {
        kind: 'time-is' as const,
        days: ['sat' as const, 'sun' as const],
      },
      sources: [
        {
          kind: 'device-becomes' as const,
          deviceId: 3,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
        {
          kind: 'detection' as const,
          deviceIds: [9],
          subjects: [{ macro: 'person' as const }],
        },
      ],
    }
    const values = linkedTriggerValues(params)
    expect(values['onFor']).toBe(300)
    expect(values['condition']).toEqual({
      kind: 'time-is',
      days: ['sat', 'sun'],
    })
    expect(linkedTriggerParamsOf(values)).toEqual({
      ...params,
      capability: 'switch',
    })
  })

  it('carries an audio source: labels with a score, a loud threshold, or both', () => {
    const params = {
      targetDeviceId: 4,
      action: 'on' as const,
      sources: [
        { kind: 'audio' as const, deviceId: 9, labels: ['scream', 'alarm'], minScore: 0.6 },
        { kind: 'audio' as const, deviceId: 9, loudDbfs: -20 },
      ],
    }
    expect(linkedTriggerParamsOf(linkedTriggerValues(params))).toEqual({
      ...params,
      capability: 'switch',
    })
  })

  it('refuses an audio source with nothing to hear: no labels and no loud threshold, or an empty label list', () => {
    const withSource = (source: Record<string, unknown>) => ({
      targetDeviceId: 4,
      action: 'on',
      sources: [{ kind: 'audio', deviceId: 9, ...source }],
    })
    expect(LinkedTriggerParamsSchema.safeParse(withSource({})).success).toBe(false)
    expect(LinkedTriggerParamsSchema.safeParse(withSource({ labels: [] })).success).toBe(false)
    expect(LinkedTriggerParamsSchema.safeParse(withSource({ labels: ['silence'] })).success).toBe(
      false,
    )
    expect(LinkedTriggerParamsSchema.safeParse(withSource({ loudDbfs: -20 })).success).toBe(true)
  })

  it('a plain trigger writes neither a duration nor a window', () => {
    const values = linkedTriggerValues({
      targetDeviceId: 4,
      action: 'on',
      sources: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
    })
    expect(Object.keys(values).sort()).toEqual(['action', 'target', 'when'])
  })

  it('refuses a duration on anything but "on"', () => {
    expect(() =>
      linkedTriggerValues({
        targetDeviceId: 4,
        action: 'toggle',
        onForSeconds: 60,
        sources: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
      }),
    ).toThrow(/can be held for a time/)
  })

  it('answers null for values it cannot read rather than guessing', () => {
    expect(linkedTriggerParamsOf({})).toBeNull()
    expect(
      linkedTriggerParamsOf({
        target: 1,
        action: { actionId: 'switch.dim' },
        when: [],
      }),
    ).toBeNull()
    expect(
      linkedTriggerParamsOf({
        target: 1,
        action: { actionId: 'switch.on' },
        when: [{ kind: 'stationary', deviceIds: [2], phase: 'appeared' }],
      }),
    ).toBeNull()
  })
})

describe('the device-state limit ("only while night")', () => {
  const night = {
    deviceId: 77,
    cap: 'binary',
    fieldPath: 'on',
    operator: 'eq' as const,
    value: false,
  }
  const base = {
    targetDeviceId: 4,
    action: 'on' as const,
    sources: [{ kind: 'device-event' as const, deviceId: 3, category: 'doorbell' }],
  }

  it('round-trips as the condition parameter and the condition input', () => {
    const condition = { kind: 'device-is' as const, ...night }
    const values = linkedTriggerValues({ ...base, condition })
    expect(values['condition']).toEqual(condition)
    expect(linkedTriggerParamsOf(values)?.condition).toEqual(condition)
  })

  it('a trigger without it writes no condition input', () => {
    expect(Object.keys(linkedTriggerValues(base))).not.toContain('condition')
  })
})

describe('migrateLinkedTriggerValues (D1144)', () => {
  const night = {
    deviceId: 77,
    cap: 'binary',
    fieldPath: 'on',
    operator: 'eq' as const,
    value: false,
  }
  const window = { days: ['sat' as const, 'sun' as const] }
  const rest = {
    target: 4,
    action: { actionId: 'switch.on' },
    when: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
    marker: 'kept',
  }

  it('an activeWindow becomes a time-is leaf and the legacy key is gone', () => {
    const out = migrateLinkedTriggerValues({ ...rest, active: window })
    expect(out.status).toBe('migrated')
    expect(out.values).toEqual({
      ...rest,
      condition: { kind: 'time-is', ...window },
    })
  })

  it('an activeWhen becomes a device-is leaf', () => {
    const out = migrateLinkedTriggerValues({ ...rest, activeWhen: night })
    expect(out.status).toBe('migrated')
    expect(out.values).toEqual({
      ...rest,
      condition: { kind: 'device-is', ...night },
    })
  })

  it('both become all[time-is, device-is]', () => {
    const out = migrateLinkedTriggerValues({
      ...rest,
      active: window,
      activeWhen: night,
    })
    expect(out.values).toEqual({
      ...rest,
      condition: {
        kind: 'all',
        children: [
          { kind: 'time-is', ...window },
          { kind: 'device-is', ...night },
        ],
      },
    })
  })

  it('neither is unchanged, and the migrated output is a fixed point', () => {
    expect(migrateLinkedTriggerValues(rest)).toEqual({
      status: 'unchanged',
      values: rest,
    })
    const once = migrateLinkedTriggerValues({ ...rest, active: window })
    expect(migrateLinkedTriggerValues(once.values).status).toBe('unchanged')
  })

  it('a legacy value that does not parse is unreadable and returned as it was', () => {
    const values = { ...rest, active: { days: [] } }
    expect(migrateLinkedTriggerValues(values)).toEqual({
      status: 'unreadable',
      values,
    })
  })
})

describe('the generic action form (planning#1084)', () => {
  const sources = [{ kind: 'device-event' as const, deviceId: 3, category: 'doorbell' }]

  it('carries any vocabulary action with its typed args and reads it back', () => {
    const params = {
      targetDeviceId: 1,
      action: { actionId: 'brightness.set', args: { level: 40 } },
      sources,
    }
    const values = linkedTriggerActionValues(params)
    expect(values['action']).toEqual({
      actionId: 'brightness.set',
      args: { level: 40 },
    })
    expect(linkedTriggerActionParamsOf(values)).toEqual(params)
  })

  it('reads the plain action id an earlier release stored', () => {
    const values = linkedTriggerActionValues({
      targetDeviceId: 1,
      action: { actionId: 'switch.toggle' },
      sources,
    })
    expect(linkedTriggerActionParamsOf(values)?.action).toEqual({
      actionId: 'switch.toggle',
    })
    expect(linkedTriggerParamsOf(values)?.action).toBe('toggle')
  })

  it('a generic action the plain form cannot name is unreadable to it, never rewritten', () => {
    const values = linkedTriggerActionValues({
      targetDeviceId: 1,
      action: { actionId: 'brightness.set', args: { level: 40 } },
      sources,
    })
    expect(linkedTriggerParamsOf(values)).toBeNull()
  })

  it('refuses an argUnits entry for an arg the action lacks or a unit it does not declare', () => {
    const action = { actionId: 'brightness.set', args: { level: 40 } }
    expect(() =>
      linkedTriggerActionValues({
        targetDeviceId: 1,
        sources,
        action: { ...action, argUnits: { nope: '%' } },
      }),
    ).toThrow(/takes no .*nope/)
    expect(() =>
      linkedTriggerActionValues({
        targetDeviceId: 1,
        sources,
        action: { ...action, argUnits: { level: 'furlong' } },
      }),
    ).toThrow(/is not picked in .*furlong/)
  })

  it('refuses an action the vocabulary lacks and args that do not fit it', () => {
    const base = { targetDeviceId: 1, sources }
    expect(() => linkedTriggerActionValues({ ...base, action: { actionId: 'nope.go' } })).toThrow(
      /not a vocabulary action/,
    )
    expect(() =>
      linkedTriggerActionValues({
        ...base,
        action: { actionId: 'brightness.set', args: { level: 400 } },
      }),
    ).toThrow(/does not fit/)
    expect(() =>
      linkedTriggerActionValues({
        ...base,
        action: { actionId: 'brightness.set' },
      }),
    ).toThrow(/required/)
    expect(() =>
      linkedTriggerActionValues({
        ...base,
        action: { actionId: 'switch.toggle', args: { level: 1 } },
      }),
    ).toThrow(/takes no/)
  })

  it('turns off after a time only what a turn-on action turned on', () => {
    const base = { targetDeviceId: 1, sources, onForSeconds: 30 }
    expect(
      linkedTriggerActionParamsOf(
        linkedTriggerActionValues({
          ...base,
          action: { actionId: 'switch.on' },
        }),
      )?.onForSeconds,
    ).toBe(30)
    expect(() =>
      linkedTriggerActionValues({
        ...base,
        action: { actionId: 'switch.toggle' },
      }),
    ).toThrow(/can be turned off after a time/)
  })

  it('a camera limited to areas, off again when they are empty, reads back as written', () => {
    const params = {
      targetDeviceId: 1,
      action: { actionId: 'switch.on' },
      onForSeconds: 30,
      onForAreaEmpty: true as const,
      sources: [
        {
          kind: 'detection' as const,
          deviceIds: [9],
          subjects: [{ macro: 'person' as const }],
          zones: ['gate'],
        },
      ],
    }
    const values = linkedTriggerActionValues(params)
    expect(linkedTriggerActionParamsOf(values)).toEqual(params)
    // a template form stores "off" as false: the same as no choice
    const off = linkedTriggerActionParamsOf({ ...values, onForAreaEmpty: false })
    expect(off).not.toBeNull()
    expect(off).not.toHaveProperty('onForAreaEmpty')
  })

  it('a two-state source, off again when it ends, reads back as written', () => {
    const params = {
      targetDeviceId: 1,
      action: { actionId: 'switch.on' },
      onForSeconds: 5,
      onForSourceEnds: true as const,
      sources: [
        {
          kind: 'device-becomes' as const,
          deviceId: 9,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
        {
          kind: 'device-becomes' as const,
          deviceId: 10,
          cap: 'contact',
          fieldPath: 'open',
          becomes: false,
        },
      ],
    }
    const values = linkedTriggerActionValues(params)
    expect(values).toMatchObject({ onForSourceEnds: true })
    expect(linkedTriggerActionParamsOf(values)).toEqual(params)
    // a template form stores "off" as false: the same as no choice
    const off = linkedTriggerActionParamsOf({ ...values, onForSourceEnds: false })
    expect(off).not.toBeNull()
    expect(off).not.toHaveProperty('onForSourceEnds')
    // a link stored before the choice existed has no such key
    const { onForSourceEnds: _choice, ...before } = params
    expect(linkedTriggerActionValues(before)).not.toHaveProperty('onForSourceEnds')
  })

  it('waiting for the source to end needs a time, two-state sources only, and no area wait', () => {
    const base = { targetDeviceId: 1, action: { actionId: 'switch.on' } }
    const motion = {
      kind: 'device-becomes' as const,
      deviceId: 9,
      cap: 'motion',
      fieldPath: 'detected',
      becomes: true,
    }
    const ends = { ...base, onForSeconds: 5, onForSourceEnds: true as const }
    expect(() => linkedTriggerActionValues({ ...ends, sources: [motion] })).not.toThrow()
    expect(() =>
      linkedTriggerActionValues({ ...base, onForSourceEnds: true, sources: [motion] }),
    ).toThrow(/needs a time/)
    const never = [
      { kind: 'device-fired' as const, deviceId: 3 },
      { ...motion, becomes: 'open' },
      { kind: 'detection' as const, deviceIds: [9], subjects: [{ macro: 'person' as const }] },
    ]
    for (const source of never) {
      expect(() => linkedTriggerActionValues({ ...ends, sources: [motion, source] })).toThrow(
        /becomes true or false/,
      )
    }
    expect(() =>
      linkedTriggerActionValues({ ...ends, onForAreaEmpty: true, sources: [motion] }),
    ).toThrow(/not both/)
  })

  it('waiting for the empty area needs a time, and an area list is never empty', () => {
    const base = { targetDeviceId: 1, action: { actionId: 'switch.on' } }
    expect(() => linkedTriggerActionValues({ ...base, sources, onForAreaEmpty: true })).toThrow(
      /needs a time/,
    )
    expect(() =>
      linkedTriggerActionValues({
        ...base,
        sources: [
          { kind: 'detection', deviceIds: [9], subjects: [{ macro: 'person' }], zones: [] },
        ],
      }),
    ).toThrow()
  })
})
