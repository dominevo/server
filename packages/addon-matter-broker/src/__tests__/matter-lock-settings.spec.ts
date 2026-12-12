/**
 * DoorLock settings of an Aqara U200 as the HA Matter integration shows them (wrong-code
 * limit 10, keypad disable 60 s, operating mode normal, one-touch off) against the node's
 * reported attributes. The fixture is the attribute set a lock reports, never a device.
 */
import { DeviceType, type ConfigFieldWithValue } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MatterAttributeWrite } from '../matter-controller.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { buildLockSettingsSchema, planLockSettingsWrite } from '../matter-lock-settings.js'
import { activeEndpoint, type DeviceFixture } from './matter-device-fixture.js'

const BROKER = 'b1'
const NODE = '1'
const LOCK_ENDPOINT = 1

/** U200 per the HA comparison: no AutoRelockTime, no SoundVolume. Mask 0xFFE0-style: bits set = unsupported. */
const U200: Readonly<Record<number, unknown>> = {
  0x0000: 1,
  0x0002: true,
  0x0025: 0,
  // Normal (bit 0) and NoRemoteLockUnlock (bit 3) supported; the other bits unsupported.
  0x0026: 0xfff6,
  0x0029: false,
  0x0030: 10,
  0x0031: 60,
  0x0033: false,
  0xfffb: [0x0, 0x2, 0x25, 0x26, 0x29, 0x30, 0x31, 0x33],
}

function seed(attrs: Readonly<Record<number, unknown>>): void {
  for (const [id, value] of Object.entries(attrs)) {
    matterNodes.recordAttribute(BROKER, {
      nodeId: NODE,
      endpointId: LOCK_ENDPOINT,
      clusterId: MatterClusterId.DoorLock,
      attributeId: Number(id),
      value,
    })
  }
}

function fieldsOf(fixture: DeviceFixture): Record<string, ConfigFieldWithValue> {
  const out: Record<string, ConfigFieldWithValue> = {}
  for (const section of fixture.device.getSettingsUISchema().sections) {
    for (const field of section.fields) if ('key' in field) out[field.key] = field
  }
  return out
}

async function lock(): Promise<DeviceFixture> {
  return activeEndpoint({
    type: DeviceType.Lock,
    capabilities: ['lock-control'],
    endpointId: LOCK_ENDPOINT,
  })
}

describe('lock settings', () => {
  const writes: MatterAttributeWrite[] = []
  beforeEach(() => {
    writes.length = 0
    matterNodes.clear()
    matterCommands.setWriter(async (_broker, write) => {
      writes.push(write)
    })
  })
  afterEach(() => {
    matterNodes.clear()
    matterCommands.clear()
  })

  it('shows the attributes the lock reports, with the reported values', async () => {
    seed(U200)
    const fields = fieldsOf(await lock())
    expect(fields['lockWrongCodeEntryLimit']).toMatchObject({
      type: 'number',
      value: 10,
    })
    expect(fields['lockUserCodeTemporaryDisableTime']).toMatchObject({
      type: 'number',
      value: 60,
    })
    expect(fields['lockOperatingMode']).toMatchObject({
      type: 'select',
      value: '0',
    })
    expect(fields['lockOneTouchLocking']).toMatchObject({
      type: 'boolean',
      value: false,
    })
    // read-only by the spec: shown, not editable
    expect(fields['lockActuatorEnabled']).toMatchObject({
      disabled: true,
      value: true,
    })
  })

  it('offers Normal and Passage only when supported, plus the current mode', async () => {
    seed(U200)
    // U200: Normal + NoRemoteLockUnlock supported, currently Normal -> only Normal is offered.
    expect(fieldsOf(await lock())['lockOperatingMode']).toMatchObject({
      value: '0',
      options: [{ value: '0' }],
    })
    seed({ 0x0026: 0xffe6 }) // Normal + Passage supported
    const mode = fieldsOf(await lock())['lockOperatingMode']
    expect(mode).toMatchObject({ options: [{ value: '0' }, { value: '4' }] })
    expect(mode).not.toMatchObject({ disabled: true })
  })

  it('shows a current mode that is never settable, so the select is not empty, and lets Normal back', async () => {
    seed({ ...U200, 0x0025: 3 })
    const fixture = await lock()
    expect(fieldsOf(fixture)['lockOperatingMode']).toMatchObject({
      value: '3',
      options: [{ value: '0' }, { value: '3' }],
    })
    await fixture.device.applySettingsPatch({ lockOperatingMode: '0' })
    expect(writes.map((w) => [w.attributeName, w.value])).toEqual([['operatingMode', 0]])
  })

  it('reads the supported-modes mask reported as a named-bit record too, and writes through it', async () => {
    seed({
      ...U200,
      // matter.js names the bits; a SET bit is a mode the lock does not support.
      0x0026: {
        normal: false,
        vacation: true,
        privacy: true,
        noRemoteLockUnlock: true,
        passage: false,
      },
    })
    const fixture = await lock()
    expect(fieldsOf(fixture)['lockOperatingMode']).toMatchObject({
      options: [{ value: '0' }, { value: '4' }],
    })
    await fixture.device.applySettingsPatch({ lockOperatingMode: '4' })
    expect(writes.map((w) => [w.attributeName, w.value])).toEqual([['operatingMode', 4]])
  })

  it('carries the translation keys of the fields and of the select options', async () => {
    seed({
      ...U200,
      0x0024: 3,
      0xfffb: [0x0, 0x2, 0x25, 0x26, 0x29, 0x30, 0x31, 0x33, 0x24],
    })
    const fields = fieldsOf(await lock())
    expect(fields['lockWrongCodeEntryLimit']).toMatchObject({
      labelKey: 'matter-broker:lock_settings.lockWrongCodeEntryLimit.label',
      descriptionKey: 'matter-broker:lock_settings.lockWrongCodeEntryLimit.description',
    })
    expect(fields['lockSoundVolume']).toMatchObject({
      options: expect.arrayContaining([
        expect.objectContaining({
          value: '3',
          labelKey: 'matter-broker:lock_settings.soundVolumeOption.3.label',
        }),
      ]),
    })
  })

  it('does not offer an attribute the lock does not have', async () => {
    seed(U200)
    const fields = fieldsOf(await lock())
    expect(fields['lockAutoRelockTime']).toBeUndefined()
    expect(fields['lockSoundVolume']).toBeUndefined()
  })

  it('offers auto-relock and sound volume on a lock that lists them', async () => {
    seed({
      ...U200,
      0x0023: 0,
      0x0024: 3,
      0xfffb: [0x0, 0x2, 0x25, 0x26, 0x29, 0x30, 0x31, 0x33, 0x23, 0x24],
    })
    const fields = fieldsOf(await lock())
    expect(fields['lockAutoRelockTime']).toMatchObject({
      type: 'number',
      value: 0,
    })
    expect(fields['lockSoundVolume']).toMatchObject({
      type: 'select',
      value: '3',
    })
  })

  it('has no lock section on a node that reported none of them', async () => {
    const fixture = await lock()
    expect(fixture.device.getSettingsUISchema().sections).toEqual([])
  })

  it('writes the attribute with the value, on the lock endpoint', async () => {
    seed(U200)
    const fixture = await lock()
    await fixture.device.applySettingsPatch({ lockWrongCodeEntryLimit: 5 })
    expect(writes).toEqual([
      {
        nodeId: NODE,
        endpointId: LOCK_ENDPOINT,
        clusterId: MatterClusterId.DoorLock,
        attributeId: 0x30,
        attributeName: 'wrongCodeEntryLimit',
        value: 5,
      },
    ])
  })

  it('writes a switch and an enum as the attribute values', async () => {
    seed(U200)
    const fixture = await lock()
    await fixture.device.applySettingsPatch({ lockOneTouchLocking: true })
    expect(writes.map((w) => [w.attributeName, w.value])).toEqual([['enableOneTouchLocking', true]])
  })

  it('writes only what changed when the form posts every field', async () => {
    seed({
      ...U200,
      0x0023: 0,
      0xfffb: [0x0, 0x2, 0x25, 0x26, 0x29, 0x30, 0x31, 0x33, 0x23],
    })
    const fixture = await lock()
    await fixture.device.applySettingsPatch({
      lockWrongCodeEntryLimit: 10,
      lockUserCodeTemporaryDisableTime: 60,
      lockOperatingMode: '0',
      lockActuatorEnabled: true,
      lockAutoRelockTime: 30,
      lockOneTouchLocking: false,
    })
    expect(writes.map((w) => [w.attributeName, w.value])).toEqual([['autoRelockTime', 30]])
  })

  it('never writes Vacation, Privacy or NoRemoteLockUnlock, even when the lock supports them', async () => {
    seed({ ...U200, 0x0026: 0xffe0 }) // every mode supported
    const fixture = await lock()
    for (const mode of ['1', '2', '3']) {
      await expect(fixture.device.applySettingsPatch({ lockOperatingMode: mode })).rejects.toThrow(
        /lockOperatingMode/,
      )
    }
    expect(writes).toEqual([])
    await fixture.device.applySettingsPatch({ lockOperatingMode: '4' })
    expect(writes.map((w) => [w.attributeName, w.value])).toEqual([['operatingMode', 4]])
  })

  it('refuses Passage when the mask excludes it', async () => {
    seed(U200)
    await expect(
      (await lock()).device.applySettingsPatch({ lockOperatingMode: '4' }),
    ).rejects.toThrow(/lockOperatingMode/)
    expect(writes).toEqual([])
  })

  it('refuses a field the lock does not have, and writes nothing', async () => {
    seed(U200)
    const fixture = await lock()
    await expect(
      fixture.device.applySettingsPatch({
        lockWrongCodeEntryLimit: 5,
        lockAutoRelockTime: 30,
      }),
    ).rejects.toThrow(/lockAutoRelockTime/)
    expect(writes).toEqual([])
  })

  it('refuses a read-only field and an out-of-range value', async () => {
    seed(U200)
    const fixture = await lock()
    await expect(
      fixture.device.applySettingsPatch({ lockActuatorEnabled: false }),
    ).rejects.toThrow()
    await expect(
      fixture.device.applySettingsPatch({ lockWrongCodeEntryLimit: 0 }),
    ).rejects.toThrow()
    expect(writes).toEqual([])
  })

  it('does not report a write that the node refused as saved', async () => {
    seed(U200)
    matterCommands.setWriter(async () => {
      throw new Error('UNSUPPORTED_ACCESS')
    })
    const fixture = await lock()
    await expect(fixture.device.applySettingsPatch({ lockWrongCodeEntryLimit: 5 })).rejects.toThrow(
      'UNSUPPORTED_ACCESS',
    )
  })
})

describe('lock settings plan (pure)', () => {
  const read = (attrs: Readonly<Record<number, unknown>>) => (id: number) => attrs[id]

  it('treats a reported value as support when the node sent no attribute list', () => {
    const { 0xfffb: _list, ...noList } = U200
    const schema = buildLockSettingsSchema(read(noList))
    expect(schema?.sections[0]?.fields.map((f) => ('key' in f ? f.key : ''))).toContain(
      'lockWrongCodeEntryLimit',
    )
  })

  it.each([
    ['a partial record', { normal: false, passage: false }],
    ['a string', 'all'],
    [
      'a record with a non-boolean bit',
      {
        normal: 'no',
        vacation: true,
        privacy: true,
        noRemoteLockUnlock: true,
        passage: true,
      },
    ],
  ])('treats %s as no mask: locked, nothing written', (_name, mask) => {
    const bad = { ...U200, 0x0026: mask }
    const field = buildLockSettingsSchema(read(bad))?.sections[0]?.fields.find(
      (f) => 'key' in f && f.key === 'lockOperatingMode',
    )
    expect(field).toMatchObject({ disabled: true, options: [{ value: '0' }] })
    expect(planLockSettingsWrite({ lockOperatingMode: '4' }, read(bad)).refused).toHaveLength(1)
  })

  it('without a reported mask the mode is shown locked and never written', () => {
    const { 0x0026: _mask, ...noMask } = U200
    const field = buildLockSettingsSchema(read(noMask))?.sections[0]?.fields.find(
      (f) => 'key' in f && f.key === 'lockOperatingMode',
    )
    expect(field).toMatchObject({ disabled: true, options: [{ value: '0' }] })
    expect(planLockSettingsWrite({ lockOperatingMode: '3' }, read(noMask)).refused).toHaveLength(1)
    expect(planLockSettingsWrite({ lockOperatingMode: '0' }, read(noMask)).refused).toHaveLength(0)
  })
})
