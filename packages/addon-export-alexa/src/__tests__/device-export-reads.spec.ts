import { describe, expect, it } from 'vitest'
import { createDeviceExportReads, type ReadableSkill } from '../device-export-reads.js'

function skill(
  instanceId: string,
  options: {
    readonly linked?: boolean
    readonly devices?: readonly number[]
    readonly names?: Readonly<Record<number, string>>
  } = {},
): ReadableSkill {
  return {
    instanceId,
    exposedDevices: (options.devices ?? []).map((deviceId) => ({ deviceId })),
    isLinked: () => options.linked ?? false,
    pushStatus: () => 'ok',
    buildSetupBlock: async () => ({ note: `setup of ${instanceId}` }),
    exposedNameOf: async (deviceId) => options.names?.[deviceId] ?? null,
    reconcileScenes: async () => undefined,
    listScenes: () => [],
  }
}

const reads = (skills: readonly ReadableSkill[]) =>
  createDeviceExportReads('export-alexa', () => skills, ['camera', 'lock'])

describe('export-alexa device-export reads without an instance id', () => {
  const minted = skill('alexa-skill-1a2b3c4d', { linked: true, devices: [3, 4] })
  const second = skill('alexa-skill-5e6f7a8b', { devices: [4, 9] })

  it('answers for a hub whose only skill has a minted id, not export-instance-unknown', async () => {
    const r = reads([minted])
    await expect(r.getStatus({})).resolves.toMatchObject({
      linkState: 'linked',
      exposedDeviceCount: 2,
    })
    await expect(r.listSupportedDeviceKinds({})).resolves.toEqual(['camera', 'lock'])
    expect((await r.listExposedDevices({})).map((d) => d.deviceId)).toEqual(['3', '4'])
    expect((await r.listExposedEntities({})).length).toBe(2)
  })

  it('aggregates two skills: linked if any is, distinct devices, the first skill setup', async () => {
    const r = reads([minted, second])
    await expect(r.getStatus({})).resolves.toEqual({
      linkState: 'linked',
      push: 'ok',
      exposedDeviceCount: 3,
      setup: { note: 'setup of alexa-skill-1a2b3c4d' },
    })
    expect((await r.listExposedDevices({})).map((d) => d.deviceId)).toEqual(['3', '4', '9'])
    expect((await r.listExposedEntities({})).length).toBe(3)
  })

  it('no running skill answers unlinked and empty', async () => {
    const r = reads([])
    await expect(r.getStatus({})).resolves.toEqual({ linkState: 'unlinked', exposedDeviceCount: 0 })
    await expect(r.listExposedDevices({})).resolves.toEqual([])
    await expect(r.listSupportedDeviceKinds({})).resolves.toEqual(['camera', 'lock'])
  })

  it('a disabled skill is not running, so it is not in the aggregate', async () => {
    // the addon hands over only running skills: the disabled one is simply absent
    expect((await reads([second]).listExposedDevices({})).map((d) => d.deviceId)).toEqual([
      '4',
      '9',
    ])
    await expect(reads([second]).getStatus({})).resolves.toMatchObject({ linkState: 'unlinked' })
  })

  it('a named skill is that skill only; a named id nobody serves is refused', async () => {
    const r = reads([minted, second])
    await expect(r.getStatus({ instanceId: second.instanceId })).resolves.toMatchObject({
      linkState: 'unlinked',
      exposedDeviceCount: 2,
    })
    const refused = expect.objectContaining({ name: 'ExportInstanceUnknownError' })
    await expect(r.getStatus({ instanceId: 'nope' })).rejects.toEqual(refused)
    await expect(r.listExposedDevices({ instanceId: 'nope' })).rejects.toEqual(refused)
    await expect(r.listSupportedDeviceKinds({ instanceId: 'nope' })).rejects.toEqual(refused)
    await expect(r.listExposedEntities({ instanceId: 'nope' })).rejects.toEqual(refused)
  })

  it('a device held by several skills shows a name only when they all agree', async () => {
    const a = skill('a', { devices: [4, 5, 6], names: { 4: 'Porch', 5: 'Gate', 6: 'Hall' } })
    const b = skill('b', { devices: [4, 5, 6], names: { 4: 'Gate', 5: 'Gate' } })
    // 4: names differ; 5: both agree; 6: one holder has no name (it shows the device's own)
    await expect(reads([a, b]).listExposedDevices({})).resolves.toEqual([
      { deviceId: '4' },
      { deviceId: '5', exposedName: 'Gate' },
      { deviceId: '6' },
    ])
    // one skill asked by id: its own name, whatever the others say
    await expect(reads([a, b]).listExposedDevices({ instanceId: 'a' })).resolves.toEqual([
      { deviceId: '4', exposedName: 'Porch' },
      { deviceId: '5', exposedName: 'Gate' },
      { deviceId: '6', exposedName: 'Hall' },
    ])
  })

  it('the pairing block never travels in the device list', async () => {
    const secret = skill('s', { devices: [1] })
    const rows = await reads([secret]).listExposedDevices({})
    expect(JSON.stringify(rows)).not.toContain('setup')
  })
})
