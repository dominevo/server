/** Every app this addon offers in the viewer shell. */
import type { AddonPageInfo, AppDeclaration, AppPluginEntry } from '@dominevo/types'
import { buildAdminApp } from './admin-app'
import { buildDashboardsApp, buildNativeDashboardsApp } from './dashboards-app'

/** `nativeDashboards` is `null` while the bundle of the app is not built: it is not offered then. */
export function buildApps(
  addonPages: readonly AddonPageInfo[],
  nativeDashboards: AppPluginEntry | null,
): AppDeclaration[] {
  return [
    buildAdminApp(addonPages),
    buildDashboardsApp(),
    ...(nativeDashboards === null ? [] : [buildNativeDashboardsApp(nativeDashboards)]),
  ]
}
