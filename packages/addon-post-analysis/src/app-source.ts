/**
 * The Notifications app in the shell drawer (`app-source`, planning#927): the addon's own React Native
 * plugin (`rn-app/`), run inside the viewer. For EVERY user, not admin-only: a person's own rules,
 * snoozes and notifiers are theirs, and each `nc.*` action behind it checks the caller on the server.
 */
import type { AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './rn-app/plugin-version.js'

export const NOTIFICATIONS_APP_ID = 'notifications'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
const PLUGIN_HOST_API = 24

/**
 * The Notifications app. `version` is the build's cache key (`readPluginVersion`); a checkout whose
 * bundle is not built (`null`) declares no app.
 */
export function buildNotificationsApps(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: NOTIFICATIONS_APP_ID,
      label: { key: 'post-analysis:apps.notifications', fallback: 'Notifications' },
      icon: { kind: 'image', asset: 'assets/notifications-app-icon.svg' },
      order: 30,
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: PLUGIN_HOST_API,
        version,
      },
      reach: { kind: 'hub' },
      adminOnly: false,
      /** `delivery:<dlv_ref>`: a push or a link opens that entry of the person's own history (planning#1441). */
      acceptsTargets: ['delivery'],
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
