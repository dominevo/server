/**
 * The System and Diagnostics pages' addresses — the ONE builder for a link into a Diagnostics tab.
 *
 * System (`/system/settings`, the path the sidebar's "System" entry and every existing link
 * already used) keeps only Settings. Logs, Terminal, Capabilities and the API explorer
 * are the tabs of Diagnostics (`/system/diagnostics`, `?tab=`).
 *
 * Secrets are a tab of Data (`/system/storage?tab=secrets`). Data's Records tab owns
 * `?view=`, so the Secrets sub-view is `?secretsView=`.
 */

export const SYSTEM_PAGE_PATH = '/system/settings'

export const SETTINGS_TABS = ['general', 'places', 'areas'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

/** `/system/settings?tab=<tab>`: Places (the named circles presence is read against) and Areas are tabs of Settings. */
export function settingsTabHref(tab: SettingsTab): string {
  return `${SYSTEM_PAGE_PATH}?tab=${tab}`
}

export const DIAGNOSTICS_PAGE_PATH = '/system/diagnostics'

export const DIAGNOSTICS_TABS = ['logs', 'terminal', 'capabilities', 'api-explorer'] as const
export type DiagnosticsTab = (typeof DIAGNOSTICS_TABS)[number]

/** `/system/diagnostics?…&tab=<tab>`, keeping every other parameter of `search`. */
export function diagnosticsTabHref(tab: DiagnosticsTab, search = ''): string {
  const params = new URLSearchParams(search)
  params.delete('tab')
  params.set('tab', tab)
  return `${DIAGNOSTICS_PAGE_PATH}?${params.toString()}`
}

export const DATA_PAGE_PATH = '/system/storage'
