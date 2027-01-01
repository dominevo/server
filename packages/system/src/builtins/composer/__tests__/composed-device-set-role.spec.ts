/**
 * A helper whose output became a temperature (planning#1804) keeps its row. A
 * device adopted at start is not rebuilt, so nothing else moves the row's role.
 */
import { describe, expect, it, vi } from 'vitest'
import { DeviceRole, DeviceType, type IScopedLogger } from '@dominevo/types'
import { ComposedDeviceSet } from '../composed-device-set.js'
import type { PlannedBlock } from '../composer-plan.js'
import { composedDeviceClass, type ComposedDeviceHandle } from '../composed-device.js'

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

async function start(persisted: string, role: DeviceRole) {
  const applyDerivedSpec = vi.fn(async () => undefined)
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
      applyDerivedSpec,
    },
  })
  set.seedRows([{ id: 41, stableId: 'composed.b1', role: persisted }])
  const block = planned(role)
  const declaration = block.declaration
  if (declaration === null) throw new Error('no declaration')
  await set.reconcile('blocks', [declaration], [block])
  await set.reconcile('blocks', [declaration], [block])
  return applyDerivedSpec
}

describe('the role of an adopted composed row', () => {
  it('moves a number that is now a temperature, once', async () => {
    const applied = await start('numeric-sensor', DeviceRole.TemperatureSensor)
    expect(applied.mock.calls).toEqual([
      [41, { type: DeviceType.Sensor, role: 'temperature-sensor' }],
    ])
  })

  it('leaves any other row as it is', async () => {
    expect(await start('numeric-sensor', DeviceRole.NumericSensor)).not.toHaveBeenCalled()
    expect(await start('light', DeviceRole.TemperatureSensor)).not.toHaveBeenCalled()
  })
})
