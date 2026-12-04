/**
 * The Homematic CCU as an app in the shell drawer (`app-source`, D1096, planning#909): the addon's own
 * React Native plugin (`rn-app/`), run inside the viewer. Admin-only, like the admin page it mirrors:
 * the aggregator drops it for any other caller, and the CCU actions it calls are admin-gated on the
 * server as well. The admin page (`/addon/homematic-ccu`) stays, for the parts the app does not do yet.
 */
import type { AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './rn-app/plugin-version.js'

export const HOMEMATIC_APP_ID = 'homematic-ccu'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
const PLUGIN_HOST_API = 2

/**
 * The CCU app. `version` is the build's cache key (`readPluginVersion`); a checkout whose bundle is not
 * built (`null`) declares no app: the admin page stays the only surface.
 */
export function buildHomematicApps(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: HOMEMATIC_APP_ID,
      label: { key: 'provider-homematic:apps.homematicCcu', fallback: 'Homematic CCU' },
      icon: { kind: 'image', asset: 'assets/icon.svg' },
      order: 32,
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
