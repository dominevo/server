import { SECRET_CLEAR } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DEVICE_AGGREGATE_FIXTURE } from '../fixtures'
import { deviceWriter, immediatePlans, instanceWriter, scopedSettingsWriter } from '../writers'

describe('deviceWriter', () => {
  const writer = deviceWriter(DEVICE_AGGREGATE_FIXTURE, 7)

  it('sends 3 edits across 2 writers as exactly ONE updateDeviceFieldsBatch', () => {
    const plan = writer.toCalls({ name: 'Gate', fps: 20, sensitivity: 'high' })
    expect(plan.calls).toHaveLength(1)
    expect(plan.calls[0]).toEqual({
      cap: 'device-manager',
      method: 'updateDeviceFieldsBatch',
      input: {
        deviceId: 7,
        changes: [
          {
            writerCapName: 'device-config',
            writerAddonId: 'provider-a',
            key: 'name',
            value: 'Gate',
          },
          {
            writerCapName: 'device-config',
            writerAddonId: 'provider-a',
            key: 'fps',
            value: 20,
          },
          {
            writerCapName: 'motion-config',
            writerAddonId: 'provider-b',
            key: 'sensitivity',
            value: 'high',
          },
        ],
      },
    })
  })

  it('brings back only the keys of the writer that failed', () => {
    const plan = writer.toCalls({ name: 'Gate', fps: 20, sensitivity: 'high' })
    const failures = writer.readFailures(plan, [
      {
        status: 'fulfilled',
        value: {
          success: true,
          failures: [
            {
              writerCapName: 'motion-config',
              writerAddonId: 'provider-b',
              error: 'device asleep',
            },
          ],
        },
      },
    ])
    expect([...failures]).toEqual([['sensitivity', 'device asleep']])
  })

  it('brings back every key when the whole call is rejected', () => {
    const plan = writer.toCalls({ name: 'Gate', sensitivity: 'high' })
    const failures = writer.readFailures(plan, [
      { status: 'rejected', reason: new Error('offline') },
    ])
    expect([...failures].sort()).toEqual([
      ['name', 'offline'],
      ['sensitivity', 'offline'],
    ])
  })

  it('treats a refusal that names no change of the call as the whole call refused', () => {
    const plan = writer.toCalls({ name: 'Gate', sensitivity: 'high' })
    const failures = writer.readFailures(plan, [
      {
        status: 'fulfilled',
        value: {
          success: true,
          failures: [{ writerCapName: 'other-cap', writerAddonId: 'other', error: 'refused' }],
        },
      },
    ])
    expect([...failures].sort()).toEqual([
      ['name', 'refused'],
      ['sensitivity', 'refused'],
    ])
  })

  it('reports a key with no writer instead of losing it, and sends no empty call', () => {
    const plan = writer.toCalls({ unknownKey: 1 })
    expect(plan.calls).toEqual([])
    expect(plan.dropped).toEqual(['unknownKey'])
  })

  it('gives each immediate change its own call, never one batch', () => {
    const plans = immediatePlans(writer, { ledOn: false, name: 'x' })
    expect(plans.map((p) => p.calls.length)).toEqual([1, 1])
    expect(plans.map((p) => p.keysByCall[0])).toEqual([['ledOn'], ['name']])
  })
})

describe('scopedSettingsWriter', () => {
  it('sends the whole patch as one updateScopedSettings', () => {
    const writer = scopedSettingsWriter({
      addonId: 'a',
      cap: 'c',
      scope: 'cluster',
    })
    const plan = writer.toCalls({ x: 1, y: 2 })
    expect(plan.calls).toEqual([
      {
        cap: 'addon-settings',
        method: 'updateScopedSettings',
        input: {
          addonId: 'a',
          cap: 'c',
          scope: 'cluster',
          patch: { x: 1, y: 2 },
        },
      },
    ])
    expect(writer.toCalls({}).calls).toEqual([])
  })
})

describe('instanceWriter', () => {
  const stored = {
    host: 'a.local',
    password: { $secret: 'ref', v: 1 },
    token: { $secret: 'ref2', v: 1 },
  }
  const writer = instanceWriter({ id: 'inst-1', stored })

  it('omits an untouched secret, sends a typed one, and a cleared one as $secretClear', () => {
    const plan = writer.toCalls({
      host: 'b.local',
      password: { $secret: 'ref', v: 1 },
      token: SECRET_CLEAR,
    })
    expect(plan.calls[0]?.input).toEqual({
      id: 'inst-1',
      values: { host: 'b.local', token: { $secretClear: true } },
    })
    const typed = writer.toCalls({ password: 'hunter2' })
    expect(typed.calls[0]?.input).toEqual({
      id: 'inst-1',
      values: { password: 'hunter2' },
    })
  })

  it('sends nothing when nothing differs', () => {
    expect(writer.toCalls({ host: 'a.local' }).calls).toEqual([])
  })
})
