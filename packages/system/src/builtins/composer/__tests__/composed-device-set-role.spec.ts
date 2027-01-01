/**
 * A helper whose output became a temperature (planning#1804) keeps its row. A
 * device adopted at start is not rebuilt, so nothing else moves the row's role.
 */

import { DeviceRole, DeviceType, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { type ComposedDeviceHandle, composedDeviceClass } from '../composed-device.js'
import { ComposedDeviceSet } from '../composed-device-set.js'
import type { PlannedBlock } from '../composer-plan.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

function planned(role: DeviceRole): PlannedBlock {
  return {
    block: { id: 'b1', name: 'Outside', enabled: true, updatedAt: 1 },
    fields: [],
    events: [],
    problems: [],
    unwired: [],
    declaration: {
      stableId: 'composed.b1',
      name: 'Outside',
      type: DeviceType.Sensor,
      role,
      DeviceClass: composedDeviceClass(DeviceType.Sensor, []),
    },
    shape: role,
    spec: { type: DeviceType.Sensor, role },
    target: { kind: 'new' },
  }
}

async function start(persisted: string, role: DeviceRole, failures = 0) {
  let failing = failures
  const setRole = vi.fn(async () => {
    if (failing === 0) return
    failing -= 1
    throw new Error('the hub did not answer')
  })
  const device: ComposedDeviceHandle = {
    id: 41,
    name: 'Outside',
    seed: () => ({ ok: true }),
    patch: () => ({ ok: true }),
    setAvailable: () => undefined,
  }
  const set = new ComposedDeviceSet({
    logger,
    declare: async () => ({ devices: new Map([['composed.b1', device]]) }),
    devices: {
      setName: async () => undefined,
      decommission: async () => undefined,
      setRole,
      // Swallows its own write failures, as the real one does.
      applyDerivedSpec: async () => undefined,
    },
  })
  set.seedRows([{ id: 41, stableId: 'composed.b1', role: persisted }])
  const block = planned(role)
  const declaration = block.declaration
  if (declaration === null) throw new Error('no declaration')
  await set.reconcile('blocks', [declaration], [block])
  await set.reconcile('blocks', [declaration], [block])
  await set.reconcile('blocks', [declaration], [block])
  return setRole
}

describe('the role of an adopted composed row', () => {
  it('moves a number that is now a temperature, once', async () => {
    const written = await start('numeric-sensor', DeviceRole.TemperatureSensor)
    expect(written.mock.calls).toEqual([[41, 'temperature-sensor']])
  })

  it('writes again on the next declare after a failed write, until one lands', async () => {
    const written = await start('numeric-sensor', DeviceRole.TemperatureSensor, 1)
    expect(written.mock.calls).toEqual([
      [41, 'temperature-sensor'],
      [41, 'temperature-sensor'],
    ])
  })

  it('leaves any other row as it is', async () => {
    expect(await start('numeric-sensor', DeviceRole.NumericSensor)).not.toHaveBeenCalled()
    expect(await start('light', DeviceRole.TemperatureSensor)).not.toHaveBeenCalled()
  })
})
