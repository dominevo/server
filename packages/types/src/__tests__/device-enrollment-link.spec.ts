import { describe, expect, it } from 'vitest'
import { buildDeviceEnrollmentLink, parseDeviceEnrollmentLink } from '../auth/device-certificate.js'

describe('device enrollment deep link', () => {
  it('is emitted on the dominevo scheme', () => {
    const link = buildDeviceEnrollmentLink({ hub: 'https://hub.example.com', code: 'c1' })
    expect(link.startsWith('dominevo://enroll?')).toBe(true)
  })

  it('reads a link minted for the app and the dev client schemes', () => {
    for (const scheme of ['dominevo', 'dominevo.dev']) {
      const link = buildDeviceEnrollmentLink({ hub: 'https://hub.example.com', code: 'c1', scheme })
      expect(parseDeviceEnrollmentLink(link), scheme).toMatchObject({ code: 'c1' })
    }
    expect(parseDeviceEnrollmentLink('evil://enroll?code=c1')).toBeNull()
    expect(parseDeviceEnrollmentLink('camstack://enroll?code=c1')).toBeNull()
    expect(parseDeviceEnrollmentLink('camstack.dev://enroll?code=c1')).toBeNull()
  })
})
