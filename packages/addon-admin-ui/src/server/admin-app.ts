/**
 * The Admin app as the shell sees it (`app-source`, D1096). Its nav is
 * `buildAdminNavManifest()`, built from the table the sidebar is built from,
 * plus the addon pages the admin sidebar adds at runtime (`addon-pages`).
 */
import type { AddonPageInfo as ServerAddonPageInfo, AppDeclaration } from '@dominevo/types'
import { flattenPages } from '../lib/addon-pages-flatten'
import { appendAddonPageNav } from '../lib/addon-page-sections'
import { buildAdminNavManifest } from '../lib/nav-data'
import { SYSTEM_PAGE_PATH } from '../lib/system-page-url'

export const ADMIN_APP_ID = 'admin'

export function buildAdminApp(addonPages: readonly ServerAddonPageInfo[] = []): AppDeclaration {
  return {
    id: ADMIN_APP_ID,
    label: { key: 'apps.admin', fallback: 'Admin' },
    icon: { kind: 'image', asset: 'assets/app-icon.svg' },
    order: 20,
    // Served at the hub root; a browser handoff opens its session (D1094).
    entry: { kind: 'web', path: '/', auth: 'handoff' },
    reach: { kind: 'hub' },
    adminOnly: true,
    nav: appendAddonPageNav(buildAdminNavManifest(), flattenPages(addonPages)),
    takesSharedSearch: true,
    settings: { label: { key: 'apps.admin.settings', fallback: 'System' }, path: SYSTEM_PAGE_PATH },
  }
}
