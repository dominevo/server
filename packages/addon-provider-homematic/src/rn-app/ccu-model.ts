/**
 * ccu-model — the app's pure decisions: which CCU is shown, the tabs, the device search and health
 * filter, the pairing window length. No React, no host module: specced on its own.
 */
import type { CcuDeviceRow, CcuListItem, CcuProgram } from '../ccu/ccu-schemas.js'
import { deviceIssue, type DeviceIssue } from '../ui/ccu-health.js'

export type CcuTabId = 'overview' | 'devices' | 'programs' | 'pairing'

export interface CcuTab {
  readonly id: CcuTabId
  /** A key of the catalog (the page's `page.tab*` where it has one). */
  readonly labelKey: string
}

export const CCU_TABS: readonly CcuTab[] = [
  { id: 'overview', labelKey: 'page.tabOverview' },
  { id: 'devices', labelKey: 'page.tabDevices' },
  { id: 'programs', labelKey: 'page.tabPrograms' },
  { id: 'pairing', labelKey: 'page.tabPairing' },
]

/**
 * The CCU the app shows: the one picked, else the first connected one, else the first. `undefined`
 * only for an empty list (nothing is "selected" before the list has answered, the caller checks that).
 */
export function selectCcu(
  ccus: readonly CcuListItem[],
  picked: string | null,
): CcuListItem | undefined {
  return (
    ccus.find((ccu) => ccu.integrationId === picked) ?? ccus.find((c) => c.connected) ?? ccus[0]
  )
}

/** The CCU picker exists only when there is a choice to make. */
export function showsCcuPicker(ccus: readonly CcuListItem[]): boolean {
  return ccus.length > 1
}

export const ISSUE_ORDER: readonly DeviceIssue[] = [
  'unreach',
  'sabotage',
  'lowBattery',
  'configPending',
  'ok',
]

export interface DeviceFilter {
  readonly search: string
  /** `null` = every health state. */
  readonly issue: DeviceIssue | null
}

function searchText(row: CcuDeviceRow): string {
  return [row.name ?? '', row.address, row.type, ...row.rooms, ...row.functions]
    .join('\n')
    .toLowerCase()
}

/** Devices matching the search words (every word, anywhere) and the health chip, in name order. */
export function filterDevices(
  rows: readonly CcuDeviceRow[],
  filter: DeviceFilter,
): readonly CcuDeviceRow[] {
  const words = filter.search
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '')
  return rows
    .filter((row) => filter.issue === null || deviceIssue(row) === filter.issue)
    .filter((row) => {
      const text = searchText(row)
      return words.every((word) => text.includes(word))
    })
    .slice()
    .sort((a, b) => (a.name ?? a.address).localeCompare(b.name ?? b.address))
}

/** How many devices sit in each health state, for the chips; states nobody is in are omitted. */
export function issueCounts(
  rows: readonly CcuDeviceRow[],
): readonly { readonly issue: DeviceIssue; readonly count: number }[] {
  return ISSUE_ORDER.map((issue) => ({
    issue,
    count: rows.filter((row) => deviceIssue(row) === issue).length,
  })).filter((entry) => entry.count > 0)
}

export const PAIRING_DEFAULT_SECONDS = 60
const PAIRING_MAX_SECONDS = 3600

/** The window length typed by the operator; `null` unless a whole number the CCU accepts (1–3600). */
export function parsePairingSeconds(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value >= 1 && value <= PAIRING_MAX_SECONDS ? value : null
}

/** Programs the operator made first, Dominevo's own key programs last; each group by name. */
export function sortPrograms(programs: readonly CcuProgram[]): readonly CcuProgram[] {
  return programs
    .slice()
    .sort(
      (a, b) =>
        Number(a.createdByDominevo) - Number(b.createdByDominevo) || a.name.localeCompare(b.name),
    )
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** A timestamp in the viewer's language; an em dash for "the CCU did not say". */
export function whenText(epochMs: number | null, language: string): string {
  if (epochMs === null) return '—'
  return new Date(epochMs).toLocaleString(language)
}
