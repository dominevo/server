/**
 * The Homematic CCU as an app in the shell drawer (`app-source`, D1096, planning#909): the addon's own
 * React Native plugin (`rn-app/`), run inside the viewer. Admin-only, like the admin page it mirrors:
 * the aggregator drops it for any other caller, and the CCU actions it calls are admin-gated on the
 * server as well. The admin page (`/addon/homematic-ccu`) stays for the admin UI; the app matches it.
 */
import type { AppDeclaration, AppPluginEntry } from '@dominevo/types'

export const HOMEMATIC_APP_ID = 'homematic-ccu'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
export const PLUGIN_HOST_API = 13

/**
 * The CCU app. `entry` names the builds of the package (`readAppEntry`); a checkout whose bundle is not
 * built (`null`) declares no app: the admin page stays the only surface.
 */
export function buildHomematicApps(entry: AppPluginEntry | null): readonly AppDeclaration[] {
  if (entry === null) return []
  return [
    {
      id: HOMEMATIC_APP_ID,
      label: { key: 'provider-homematic:apps.homematicCcu', fallback: 'Homematic CCU' },
      icon: { kind: 'image', asset: 'assets/icon.svg' },
      order: 32,
      entry,
      reach: { kind: 'hub' },
      adminOnly: true,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
