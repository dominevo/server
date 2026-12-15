/**
 * The Zigbee network as an app in the shell drawer (`app-source`, D1096, planning#909): the addon's
 * own React Native plugin (`rn-app/`), run inside the viewer. Admin-only, like the admin page it
 * mirrors: the aggregator drops it for any other caller, and the mesh actions it calls are
 * admin-gated on the server as well.
 */
import type { AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './rn-app/plugin-version.js'

export const APP_ID = 'zigbee-network'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
const PLUGIN_HOST_API = 13

/**
 * The Zigbee app. `version` is the build's cache key (`readPluginVersion`); a checkout whose bundle is
 * not built (`null`) declares no app: the admin page stays the only surface.
 */
export function buildApp(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: APP_ID,
      label: { key: 'provider-zigbee-z2m:apps.zigbeeNetwork', fallback: 'Zigbee network' },
      icon: { kind: 'image', asset: 'assets/icon.svg' },
      order: 33,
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
