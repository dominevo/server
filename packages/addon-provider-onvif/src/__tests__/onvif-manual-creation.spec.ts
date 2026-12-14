/** The Add device dialog hides "Enter parameters" unless the provider names the type it creates. */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { OnvifProviderAddon } from '../addon.js'

describe('onvif manual creation', () => {
  it('names Camera as the type typed parameters create', async () => {
    const provider = new OnvifProviderAddon()
    expect(await provider.getManualCreationType()).toEqual({ deviceType: DeviceType.Camera })
  })

  it('answers a creation schema for that type', async () => {
    const provider = new OnvifProviderAddon()
    const { deviceType } = await provider.getManualCreationType()
    expect(deviceType).toBe(DeviceType.Camera)
    if (deviceType === null) throw new Error('no creation type')
    const schema = await provider.getChildCreationSchema({ type: deviceType })
    const keys = (schema?.sections ?? []).flatMap((s) =>
      s.fields.flatMap((f) => ('key' in f ? [f.key] : [])),
    )
    expect(keys).toEqual(expect.arrayContaining(['host', 'username', 'password']))
  })
})
