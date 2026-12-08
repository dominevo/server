import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import type { HmSysVar } from 'nodehomematic'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HmSystemVariableDevice } from '../devices/hm-system-variable-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { RecordingLogger } from './recording-logger.js'

const INT = 'int-1'

function rig(config: Record<string, unknown>) {
  const providers = new Map<string, unknown>()
  const logger = new RecordingLogger()
  let runtime: IDeviceRuntimeState | null = null
  // A DeviceContext is the kernel's own object; the spec supplies only what this device reads.
  const ctx = {
    id: 21,
    stableId: `hm:${INT}:gateway-sysvar-1001`,
    parentDeviceId: 7,
    deviceMeta: {
      type: DeviceType.Sensor,
      name: 'Presence',
      location: null,
      disabled: false,
      addonId: 'provider-homematic',
      metadata: {},
    },
    persistedConfig: config,
    initialRuntimeState: {},
    eventBus: {
      emit: vi.fn(),
      subscribe: vi.fn(() => () => {}),
      getRecent: vi.fn(() => []),
    },
    persistConfig: vi.fn(async () => {}),
    fetchDevice: vi.fn(async () => ({
      deviceState: { setCapSlice: vi.fn(async () => {}) },
    })),
    devices: { getChildren: vi.fn(async () => []) },
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    api: { deviceManager: { setMetadata: { mutate: vi.fn(async () => {}) } } },
    logger,
  } as unknown as DeviceContext
  return {
    ctx,
    providers,
    logger,
    slice: (cap: string) => runtime?.getCapState(cap),
  }
}

function sv(seed: Partial<HmSysVar> & Pick<HmSysVar, 'id' | 'name' | 'type'>): HmSysVar {
  return { value: null, writable: false, isInternal: false, ...seed }
}

const base = { integrationId: INT, system: 'homematic' }

afterEach(() => homematicFacades.clear())

describe('HmSystemVariableDevice', () => {
  it('a binary variable is a binary sensor that follows the gateway read', async () => {
    const r = rig({
      ...base,
      sysVarId: '1001',
      sysVarName: 'Presence',
      kind: 'binary',
    })
    const device = new HmSystemVariableDevice(r.ctx)
    await device.onActivate()
    expect([...r.providers.keys()]).toContain('binary')
    expect([...r.providers.keys()]).not.toContain('numeric-sensor')
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: true }),
    ])
    expect(r.slice('binary')).toMatchObject({ on: true })
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: false }),
    ])
    expect(r.slice('binary')).toMatchObject({ on: false })
  })

  it('a numeric variable with a unit becomes a numeric sensor in its base unit', async () => {
    const r = rig({
      ...base,
      sysVarId: '1002',
      sysVarName: 'Grid power',
      kind: 'numeric',
      unit: 'W',
    })
    await new HmSystemVariableDevice(r.ctx).onActivate()
    homematicFacades.setSystemVariables(INT, [
      sv({
        id: '1002',
        name: 'Grid power',
        type: 'FLOAT',
        value: 412.5,
        unit: 'W',
      }),
    ])
    expect([...r.providers.keys()]).toContain('numeric-sensor')
    expect([...r.providers.keys()]).not.toContain('binary')
    expect(r.slice('numeric-sensor')).toMatchObject({ value: 412.5 })
  })

  it('an enum variable reads as its label and a string as its text, both on enum-sensor', async () => {
    const e = rig({
      ...base,
      sysVarId: '1003',
      sysVarName: 'House mode',
      kind: 'enum',
      valueList: ['Home', 'Away'],
    })
    await new HmSystemVariableDevice(e.ctx).onActivate()
    const t = rig({
      ...base,
      sysVarId: '1004',
      sysVarName: 'Note',
      kind: 'text',
    })
    await new HmSystemVariableDevice(t.ctx).onActivate()
    homematicFacades.setSystemVariables(INT, [
      sv({
        id: '1003',
        name: 'House mode',
        type: 'LIST',
        value: 1,
        valueList: ['Home', 'Away'],
      }),
      sv({ id: '1004', name: 'Note', type: 'STRING', value: 'hello' }),
    ])
    expect(e.slice('enum-sensor')).toMatchObject({ value: 'Away' })
    expect(t.slice('enum-sensor')).toMatchObject({ value: 'hello' })
  })

  it('takes the last read at activation, so a new device does not wait for the next one', async () => {
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: true }),
    ])
    const r = rig({
      ...base,
      sysVarId: '1001',
      sysVarName: 'Presence',
      kind: 'binary',
    })
    await new HmSystemVariableDevice(r.ctx).onActivate()
    expect(r.slice('binary')).toMatchObject({ on: true })
  })

  it('a read that does not carry the variable changes nothing (D49)', async () => {
    const r = rig({
      ...base,
      sysVarId: '1001',
      sysVarName: 'Presence',
      kind: 'binary',
    })
    await new HmSystemVariableDevice(r.ctx).onActivate()
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: true }),
    ])
    homematicFacades.setSystemVariables(INT, [])
    expect(r.slice('binary')).toMatchObject({ on: true })
    expect(
      r.logger.lines.some(
        (l) => l.message.includes('not in the CCU read') && l.tags['deviceId'] === 21,
      ),
    ).toBe(true)
  })

  it('a value that does not fit its type keeps the state and says so on the device', async () => {
    const r = rig({
      ...base,
      sysVarId: '1001',
      sysVarName: 'Presence',
      kind: 'binary',
    })
    await new HmSystemVariableDevice(r.ctx).onActivate()
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: true }),
    ])
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: 'x' }),
    ])
    expect(r.slice('binary')).toMatchObject({ on: true })
    expect(r.logger.lines.some((l) => l.level === 'warn' && l.tags['deviceId'] === 21)).toBe(true)
  })

  it('stops following the gateway once removed', async () => {
    const r = rig({
      ...base,
      sysVarId: '1001',
      sysVarName: 'Presence',
      kind: 'binary',
    })
    const device = new HmSystemVariableDevice(r.ctx)
    await device.onActivate()
    await device.removeDevice()
    homematicFacades.setSystemVariables(INT, [
      sv({ id: '1001', name: 'Presence', type: 'LOGIC', value: true }),
    ])
    expect(r.slice('binary')).not.toMatchObject({ on: true })
  })
})
