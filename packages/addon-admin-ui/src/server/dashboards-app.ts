/**
 * The dashboards as an app of the viewer shell (`app-source`, D1096; planning#765).
 *
 * `session-cookie`, and not `handoff`: the viewer signs a WebView in at the admin root and leaves a
 * `handoff` app of any other path there, while for a `session-cookie` one it names the path as the
 * landing's `next`, so the page itself is what opens.
 *
 * Offered to an administrator and to whoever holds the feature the `dashboards` cap asks for: for
 * anybody else the hub refuses every read of the page.
 */
import { type AppDeclaration, type AppPluginEntry, DASHBOARDS_FEATURE } from '@dominevo/types'

/** The `app` the feature names (`dashboards.cap.ts`): without this app the feature is granted to nobody. */
export const DASHBOARDS_APP_ID = 'dashboards'

/** The page with the whole window; `/dashboards` is the one inside the admin layout. */
export const DASHBOARDS_APP_PATH = '/dashboard'

const DASHBOARDS_ORDER = 12

export function buildDashboardsApp(): AppDeclaration {
  return {
    id: DASHBOARDS_APP_ID,
    label: { key: 'apps.dashboards', fallback: 'Dashboard' },
    icon: { kind: 'image', asset: 'assets/dashboards-app-icon.svg' },
    /** Drawer order: Viewer (10), Dashboard, Media (15), Intercom (18), Calendar (19), Admin (20). */
    order: DASHBOARDS_ORDER,
    entry: { kind: 'web', path: DASHBOARDS_APP_PATH, auth: 'session-cookie' },
    reach: { kind: 'hub' },
    adminOnly: false,
    requiresFeature: DASHBOARDS_FEATURE,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

export const DASHBOARDS_NATIVE_APP_ID = 'dashboards-native'

/** The host API the bundle of `rn-app/` is built against (`hostApi` of its `index.tsx`). */
export const DASHBOARDS_NATIVE_HOST_API = 37

/**
 * The dashboards drawn by the phone itself, while it is being built: for administrators only, beside
 * the web app. No feature of its own: `requiresFeature` would name the web app's.
 */
export function buildNativeDashboardsApp(entry: AppPluginEntry): AppDeclaration {
  const web = buildDashboardsApp()
  return {
    id: DASHBOARDS_NATIVE_APP_ID,
    label: { key: 'admin-ui:apps.dashboardsNative', fallback: 'Dashboard (beta)' },
    icon: web.icon,
    /** Right after the web dashboards. */
    order: DASHBOARDS_ORDER + 1,
    entry,
    reach: { kind: 'hub' },
    adminOnly: true,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}
