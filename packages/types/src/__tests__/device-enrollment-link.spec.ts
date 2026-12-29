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
  })

  it('carries the fingerprint of the hub key, and an app reads it back (D1313)', () => {
    const hubKey = 'ab'.repeat(32)
    const link = buildDeviceEnrollmentLink({ hub: 'https://hub.example.com', code: 'c1', hubKey })
    expect(new URL(link).searchParams.get('hk')).toBe(hubKey)
    expect(parseDeviceEnrollmentLink(link)).toEqual({
      hub: 'https://hub.example.com',
      code: 'c1',
      hubKey,
    })
  })

  it('a link without a fingerprint says so', () => {
    const link = buildDeviceEnrollmentLink({ hub: 'https://hub.example.com', code: 'c1' })
    expect(link).not.toContain('hk=')
    expect(parseDeviceEnrollmentLink(link)?.hubKey).toBeNull()
  })

  it.each([
    '',
    'ab',
    'AB'.repeat(32),
    `${'ab'.repeat(32)}00`,
  ])('a link with the fingerprint %j is no link: it never reads as one without', (hk) => {
    expect(
      parseDeviceEnrollmentLink(`dominevo://enroll?hub=https://hub.example.com&code=c1&hk=${hk}`),
    ).toBeNull()
  })
})
