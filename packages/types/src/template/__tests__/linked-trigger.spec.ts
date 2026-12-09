import { describe, expect, it } from 'vitest'
import {
  linkedTriggerParamsOf,
  linkedTriggerValues,
  migrateLinkedTriggerValues,
} from '../linked-trigger.js'

describe('linkedTriggerParamsOf', () => {
  it('reads back what linkedTriggerValues wrote', () => {
    const values = linkedTriggerValues({
      targetDeviceId: 5767,
      action: { actionId: 'switch.toggle' },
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
      action: { actionId: 'switch.toggle' },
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

  it('carries any vocabulary action with its typed args', () => {
    const params = {
      targetDeviceId: 1,
      action: { actionId: 'brightness.set', args: { level: 40 } },
      sources: [{ kind: 'device-event' as const, deviceId: 3, category: 'doorbell' }],
    }
    const values = linkedTriggerValues(params)
    expect(values['action']).toEqual({ actionId: 'brightness.set', args: { level: 40 } })
    expect(linkedTriggerParamsOf(values)).toEqual(params)
  })

  it('refuses an argUnits entry for an arg the action lacks or a unit it does not declare', () => {
    const base = {
      targetDeviceId: 1,
      sources: [{ kind: 'device-event' as const, deviceId: 3, category: 'doorbell' }],
    }
    const action = { actionId: 'brightness.set', args: { level: 40 } }
    expect(() =>
      linkedTriggerValues({ ...base, action: { ...action, argUnits: { nope: '%' } } }),
    ).toThrow(/takes no .*nope/)
    expect(() =>
      linkedTriggerValues({ ...base, action: { ...action, argUnits: { level: 'furlong' } } }),
    ).toThrow(/is not picked in .*furlong/)
  })

  it('refuses an action the vocabulary lacks and args that do not fit it', () => {
    const base = {
      targetDeviceId: 1,
      sources: [{ kind: 'device-event' as const, deviceId: 3, category: 'doorbell' }],
    }
    expect(() => linkedTriggerValues({ ...base, action: { actionId: 'nope.go' } })).toThrow(
      /not a vocabulary action/,
    )
    expect(() =>
      linkedTriggerValues({
        ...base,
        action: { actionId: 'brightness.set', args: { level: 400 } },
      }),
    ).toThrow(/does not fit/)
    expect(() => linkedTriggerValues({ ...base, action: { actionId: 'brightness.set' } })).toThrow(
      /required/,
    )
    expect(() =>
      linkedTriggerValues({
        ...base,
        action: { actionId: 'switch.toggle', args: { level: 1 } },
      }),
    ).toThrow(/takes no/)
  })

  it('carries "on for a time", a state source, a detection source and the time window', () => {
    const params = {
      targetDeviceId: 4,
      action: { actionId: 'switch.on' },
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
    expect(linkedTriggerParamsOf(values)).toEqual(params)
  })

  it('a plain trigger writes neither a duration nor a window', () => {
    const values = linkedTriggerValues({
      targetDeviceId: 4,
      action: { actionId: 'switch.on' },
      sources: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
    })
    expect(Object.keys(values).sort()).toEqual(['action', 'target', 'when'])
  })

  it.each([
    'switch.toggle',
    'switch.off',
    'fan.oscillateOn',
    'button.press',
  ])('refuses a duration on %s: only switch.on can be held', (actionId) => {
    expect(() =>
      linkedTriggerValues({
        targetDeviceId: 4,
        action: { actionId },
        onForSeconds: 60,
        sources: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
      }),
    ).toThrow(/can be held for a time/)
  })

  it('reads what a release before this one stored: the plain action id', () => {
    expect(
      linkedTriggerParamsOf({
        target: 4,
        action: { actionId: 'switch.toggle' },
        when: [{ kind: 'device-event', deviceId: 3, category: 'doorbell' }],
      })?.action,
    ).toEqual({ actionId: 'switch.toggle' })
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
    action: { actionId: 'switch.on' },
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
