/**
 * Net tools as an app in the shell drawer (`app-source`, planning#1126): the addon's own React Native
 * plugin (`rn-app/`), run inside the viewer. Not admin-only, but a person is offered it only while
 * they hold the `net-tools.use` feature (`requiresFeature`); the same feature gates every hub method
 * and data plane behind it, and what the app shows is only the caller's own hosts and keys (D1170).
 */
import { type AppDeclaration, NET_TOOLS_USE_FEATURE } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './rn-app/plugin-version.js'

export const APP_ID = 'net-tools'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
export const PLUGIN_HOST_API = 13

/**
 * The Net tools app. `version` is the build's cache key (`readPluginVersion`); a checkout whose bundle is
 * not built (`null`) declares no app: the admin page stays the only surface.
 */
export function buildApp(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: APP_ID,
      label: { key: 'net-tools:apps.netTools', fallback: 'Net tools' },
      icon: { kind: 'image', asset: 'assets/icon.svg' },
      order: 34,
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: PLUGIN_HOST_API,
        version,
      },
      reach: { kind: 'hub' },
      adminOnly: false,
      requiresFeature: NET_TOOLS_USE_FEATURE,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
