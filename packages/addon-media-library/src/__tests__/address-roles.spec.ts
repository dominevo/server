import { addressRoleSourceCapability, AddressRoleDeclSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildAddressRoles, MEDIA_ADDRESS_ROLE_ID } from '../address-roles.js'
import pkg from '../../package.json' with { type: 'json' }

describe('media-library declares its address role (D1124)', () => {
  it('declares media-library:media, many, following the client connection', () => {
    const roles = buildAddressRoles()
    expect(roles).toHaveLength(1)
    expect(AddressRoleDeclSchema.parse(roles[0])).toMatchObject({
      id: MEDIA_ADDRESS_ROLE_ID,
      owner: 'media-library',
      label: 'Media playback',
      cardinality: 'many',
      default: { follow: 'connection' },
    })
  })

  it('its label and description keys resolve through the media-library namespace in both catalogs', async () => {
    const [en, it_] = await Promise.all([
      import('../../i18n/en.json', { with: { type: 'json' } }),
      import('../../i18n/it.json', { with: { type: 'json' } }),
    ])
    const catalogs: Record<string, Readonly<Record<string, string>>> = {
      en: en.default,
      it: it_.default,
    }
    const [role] = buildAddressRoles()
    const local = (key: string | undefined): string => {
      expect(key?.startsWith('media-library:')).toBe(true)
      return (key ?? '').slice('media-library:'.length)
    }
    const labelKey = local(role?.labelKey)
    const descKey = local(role?.descriptionKey)
    expect(catalogs['en']?.[labelKey]).toBe(role?.label)
    expect(catalogs['en']?.[descKey]).toBe(role?.description)
    expect(catalogs['it']?.[labelKey]).toBe('Riproduzione media')
    expect(catalogs['it']?.[descKey]).toBeTruthy()
  })

  it('the manifest lists the capability by name', () => {
    const entry = pkg.dominevo.addons[0]
    expect(entry?.capabilities.map((c) => c.name)).toContain(addressRoleSourceCapability.name)
  })
})
