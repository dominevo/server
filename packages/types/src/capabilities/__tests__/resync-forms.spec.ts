/**
 * `resync` answers the forms a device can take (planning#1459): two methods a
 * provider MAY implement, kept on the cap a folded device already holds.
 */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import { ContainerFoldReportSchema, SetDeviceFormResultSchema } from '../device-manager.cap.js'
import { resyncCapability } from '../resync.cap.js'

describe('resync forms', () => {
  it('getForms and setForm are optional admin methods, away from automations', () => {
    for (const name of ['getForms', 'setForm'] as const) {
      const method = resyncCapability.methods[name]
      expect(method.providerOptional).toBe(true)
      expect(method.auth).toBe('admin')
      expect(typeof method.notOperatorFacing).toBe('string')
    }
    expect(resyncCapability.methods.setForm.kind).toBe('mutation')
  })

  it('setForm takes the form key and a dry run flag', () => {
    const input = resyncCapability.methods.setForm.input
    expect(input.safeParse({ deviceId: 4, key: 'cover-1', dryRun: true }).success).toBe(true)
    expect(input.safeParse({ deviceId: 4, key: 'cover-1' }).success).toBe(false)
  })

  it('the cap is offered on every type a fold can produce, not only on a container', () => {
    const types = resyncCapability.deviceTypes
    for (const type of [DeviceType.Container, DeviceType.Lock, DeviceType.Cover, DeviceType.Fan]) {
      expect(types).toContain(type)
    }
  })

  it('a refusal reaches the caller with its report', () => {
    const report = {
      deviceId: 4,
      status: 'refused',
      childDeviceId: 9,
      declaredType: 'cover',
      typeMatches: null,
      refusals: [{ code: 'owner-not-ready', owner: 'voice-export' }],
      repoint: null,
    }
    expect(ContainerFoldReportSchema.safeParse(report).success).toBe(true)
    expect(
      SetDeviceFormResultSchema.safeParse({
        status: 'refused',
        choice: null,
        refusals: [{ code: 'owner-not-ready', owner: 'voice-export' }],
        report,
        back: null,
        stamp: null,
      }).success,
    ).toBe(true)
  })
})
