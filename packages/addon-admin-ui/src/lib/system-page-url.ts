/**
 * The System and Diagnostics pages' addresses — the ONE builder for a link into a Diagnostics tab.
 *
 * System (`/system/settings`, the path the sidebar's "System" entry and every existing link
 * already used) keeps only Settings. Logs, Jobs, Terminal, Capabilities and the API explorer
 * are the tabs of Diagnostics (`/system/diagnostics`, `?tab=`).
 *
 * Secrets moved to Data (`/system/storage?tab=secrets`). Data's Records tab owns
 * `?view=`, so the Secrets sub-view is `?secretsView=`; the former System
 * address `/system/settings?tab=secrets` redirects there (`System.tsx`).
 */

export const SYSTEM_PAGE_PATH = '/system/settings'

export const DIAGNOSTICS_PAGE_PATH = '/system/diagnostics'

export const DIAGNOSTICS_TABS = [
  'logs',
  'jobs',
  'terminal',
  'capabilities',
  'api-explorer',
] as const
export type DiagnosticsTab = (typeof DIAGNOSTICS_TABS)[number]

/** Former standalone routes, each now a tab of Diagnostics. */
export const SYSTEM_LEGACY_ROUTES: readonly {
  readonly path: string
  readonly tab: DiagnosticsTab
}[] = [
  { path: '/system/capabilities', tab: 'capabilities' },
  // The API explorer's public address (planning#595): the docs link here with `?method=`.
  { path: '/system/api-explorer', tab: 'api-explorer' },
]

/** `/system/diagnostics?…&tab=<tab>`, keeping every other parameter of `search`. */
export function diagnosticsTabHref(tab: DiagnosticsTab, search = ''): string {
  const params = new URLSearchParams(search)
  params.delete('tab')
  params.set('tab', tab)
  return `${DIAGNOSTICS_PAGE_PATH}?${params.toString()}`
}

export const DATA_PAGE_PATH = '/system/storage'

/**
 * `/system/storage?tab=secrets[&secretsView=audit]` from a query written for the
 * old Secrets tab (`?view=audit`). Every other parameter is carried; the old
 * `view` is renamed because Data's Records tab owns that name.
 */
export function secretsTabHref(search = ''): string {
  const params = new URLSearchParams(search)
  const legacyView = params.get('view')
  params.delete('view')
  params.set('tab', 'secrets')
  if (legacyView === 'audit') params.set('secretsView', 'audit')
  return `${DATA_PAGE_PATH}?${params.toString()}`
}
