/** Every app this addon offers in the viewer shell. */
import type { AddonPageInfo, AppDeclaration } from '@dominevo/types'
import { buildAdminApp } from './admin-app'
import { buildDashboardsApp } from './dashboards-app'

export function buildApps(addonPages: readonly AddonPageInfo[]): AppDeclaration[] {
  return [buildAdminApp(addonPages), buildDashboardsApp()]
}
