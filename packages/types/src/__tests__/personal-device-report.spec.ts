import { describe, expect, it } from 'vitest'
import {
  PERSONAL_DEVICE_MAX_LOCATIONS_PER_REPORT,
  PersonalDeviceReportInputSchema,
} from '../capabilities/personal-device-app.cap.js'

const BASE = {
  deviceId: 1,
  installationId: 'a1b2c3d4-0000-4000-8000-000000000000',
  at: 1,
}
const fix = (fixAt: number) => ({ latitude: 45, longitude: 9, fixAt })

describe('PersonalDeviceReportInputSchema.locations (planning#1317)', () => {
  it('takes a batch of up to 500 fixes', () => {
    const locations = Array.from({ length: PERSONAL_DEVICE_MAX_LOCATIONS_PER_REPORT }, (_, i) =>
      fix(i),
    )
    expect(PersonalDeviceReportInputSchema.safeParse({ ...BASE, locations }).success).toBe(true)
  })

  it('refuses 501 fixes and an empty batch', () => {
    const tooMany = Array.from({ length: 501 }, (_, i) => fix(i))
    expect(PersonalDeviceReportInputSchema.safeParse({ ...BASE, locations: tooMany }).success).toBe(
      false,
    )
    expect(PersonalDeviceReportInputSchema.safeParse({ ...BASE, locations: [] }).success).toBe(
      false,
    )
  })

  it('has no single `location` any more: it is not carried through', () => {
    const parsed = PersonalDeviceReportInputSchema.parse({
      ...BASE,
      location: fix(1),
    })
    expect('location' in parsed).toBe(false)
  })
})
