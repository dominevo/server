import { describe, expect, it } from 'vitest'
import { deviceAdoptionCapability } from '../device-adoption.cap'

const METHODS_WITH_INTEGRATION_ID = [
  'listCandidateFilters',
  'listCandidates',
  'getCandidate',
  'refresh',
  'adopt',
  'release',
] as const

const VALID: Record<(typeof METHODS_WITH_INTEGRATION_ID)[number], Record<string, unknown>> = {
  listCandidateFilters: { integrationId: 'int_1' },
  listCandidates: { integrationId: 'int_1', pageSize: 10 },
  getCandidate: { integrationId: 'int_1', childNativeId: 'c1' },
  refresh: { integrationId: 'int_1' },
  adopt: { integrationId: 'int_1', childNativeIds: ['c1'] },
  release: { integrationId: 'int_1', camDeviceId: 1 },
}

describe('device-adoption id fields are never empty (planning#1083)', () => {
  for (const name of METHODS_WITH_INTEGRATION_ID) {
    const schema = deviceAdoptionCapability.methods[name].input
    it(`${name} accepts a real call`, () => {
      expect(schema.safeParse(VALID[name]).success).toBe(true)
    })
    it(`${name} refuses an empty integrationId`, () => {
      expect(schema.safeParse({ ...VALID[name], integrationId: '' }).success).toBe(false)
    })
    it(`${name} refuses an empty addonId pin`, () => {
      expect(schema.safeParse({ ...VALID[name], addonId: '' }).success).toBe(false)
    })
  }

  it('resync refuses an empty addonId pin', () => {
    const schema = deviceAdoptionCapability.methods.resync.input
    expect(schema.safeParse({ camDeviceId: 1 }).success).toBe(true)
    expect(schema.safeParse({ camDeviceId: 1, addonId: '' }).success).toBe(false)
  })
})
