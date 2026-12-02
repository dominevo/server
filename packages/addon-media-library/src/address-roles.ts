/**
 * The connection kind the media library declares of the hub's address palette
 * (`address-role-source`, D1124): the address the apps stream library media from. Nothing is
 * stored here — the operator's choice lives in `local-network`; while nothing is flagged the
 * client keeps using whatever it is connected to.
 */
import type { AddressRoleDecl } from '@dominevo/types'

export const MEDIA_ADDRESS_ROLE_ID = 'media-library:media'

export function buildAddressRoles(): readonly AddressRoleDecl[] {
  return [
    {
      id: MEDIA_ADDRESS_ROLE_ID,
      owner: 'media-library',
      labelKey: 'media-library:addressRole.media-library.media',
      label: 'Media playback',
      descriptionKey: 'media-library:addressRole.media-library.mediaDescription',
      description:
        'The address the apps use to stream library media. Leave it automatic to use whichever address the app is connected to.',
      cardinality: 'many',
      default: { follow: 'connection' },
    },
  ]
}
