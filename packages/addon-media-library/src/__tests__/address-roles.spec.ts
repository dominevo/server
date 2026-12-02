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

  it('has its label and description in both catalogs', async () => {
    const [en, it_] = await Promise.all([
      import('../../i18n/en.json', { with: { type: 'json' } }),
      import('../../i18n/it.json', { with: { type: 'json' } }),
    ])
    expect(en.default.addressRole['media-library'].media).toBe('Media playback')
    expect(it_.default.addressRole['media-library'].media).toBe('Riproduzione media')
  })

  it('the manifest lists the capability by name', () => {
    const entry = pkg.dominevo.addons[0]
    expect(entry?.capabilities.map((c) => c.name)).toContain(addressRoleSourceCapability.name)
  })
})
