/**
 * The media library as an app in the shell drawer (`app-source`, D1096): a native route of
 * the viewer, `/media`. The `media` viewer feature gates every cap method behind it, so a
 * user without it opens the app and is answered "not allowed" rather than shown a library.
 */
import type { AppDeclaration } from '@dominevo/types'

export const APP_ID = 'media'

export function buildApp(): AppDeclaration {
  return {
    id: APP_ID,
    label: { key: 'media-library:apps.media', fallback: 'Media' },
    icon: { kind: 'image', asset: 'assets/app-icon.svg' },
    entry: { kind: 'native', route: '/media' },
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}
