/**
 * The native Admin app as the shell sees it (`app-source`, planning#1178): this addon's own React
 * Native plugin (`rn-app/`), run inside the viewer.
 *
 * It is declared NEXT TO the web Admin app (`admin-app.ts`), not in its place. An app entry has no
 * fallback and the hub does not know which host API the asking viewer speaks, so replacing the web
 * entry would leave a viewer below `PLUGIN_HOST_API` with no Admin at all. With two declarations that
 * viewer says "update the app" on this one and keeps opening the web Admin from the other.
 */
import type { AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './plugin-version'

export const ADMIN_NATIVE_APP_ID = 'admin-native'
/** The host API the plugin bundle is built against (`hostApi` of `rn-app/index.tsx`). */
export const PLUGIN_HOST_API = 13

/**
 * `version` is the build's cache key (`readPluginVersion`); a checkout whose bundle is not built
 * (`null`) declares no native app: the web Admin stays the only surface.
 */
export function buildAdminNativeApp(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: ADMIN_NATIVE_APP_ID,
      label: { key: 'apps.adminNative', fallback: 'Admin app' },
      icon: { kind: 'image', asset: 'assets/app-icon.svg' },
      // Right after the web Admin (20).
      order: 21,
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: PLUGIN_HOST_API,
        version,
      },
      reach: { kind: 'hub' },
      adminOnly: true,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
