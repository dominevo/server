/**
 * The media library as an app in the shell drawer (`app-source`, D1096): a native route of
 * the viewer, `/media`. The `media` viewer feature gates every cap method behind it, so a
 * user without it opens the app and is answered "not allowed" rather than shown a library.
 */
import type { AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './rn-app/plugin-version.js'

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

export const PLUGIN_APP_ID = 'media-plugin'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
const PLUGIN_HOST_API = 1

/**
 * The React Native plugin spike (planning#908), declared next to the native Media app and
 * admin-only until phase 2 replaces it. `version` is the build's cache key (`readPluginVersion`).
 */
export function buildPluginApp(version: string): AppDeclaration {
  return {
    id: PLUGIN_APP_ID,
    label: { key: 'media-library:apps.mediaPlugin', fallback: 'Media (plugin)' },
    icon: { kind: 'image', asset: 'assets/app-icon.svg' },
    entry: {
      kind: 'rn-plugin',
      native: PLUGIN_NATIVE_ASSET,
      web: PLUGIN_WEB_ASSET,
      hostApi: PLUGIN_HOST_API,
      version,
    },
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}
