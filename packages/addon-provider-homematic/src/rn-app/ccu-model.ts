/**
 * ccu-model — the app's pure decisions: which CCU is shown, the tabs, the device search and health
 * filter, the pairing window length. No React, no host module: specced on its own.
 */
import type {
  CcuDeviceRow,
  CcuLink,
  CcuListItem,
  CcuProgram,
  ProgramKey,
} from '../ccu/ccu-schemas.js'
import { deviceIssue, type DeviceIssue } from '../ui/ccu-health.js'

export type CcuTabId =
  | 'overview'
  | 'devices'
  | 'programs'
  | 'links'
  | 'heating'
  | 'rooms'
  | 'pairing'

export interface CcuTab {
  readonly id: CcuTabId
  /** A key of the catalog (the page's `page.tab*` where it has one). */
  readonly labelKey: string
}

export const CCU_TABS: readonly CcuTab[] = [
  { id: 'overview', labelKey: 'page.tabOverview' },
  { id: 'devices', labelKey: 'page.tabDevices' },
  { id: 'programs', labelKey: 'page.tabPrograms' },
  { id: 'links', labelKey: 'page.tabLinks' },
  { id: 'heating', labelKey: 'page.tabHeating' },
  { id: 'rooms', labelKey: 'rooms.title' },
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

export { foundDevices, justAdded } from '../ui/found-devices.js'

/** The `confirmCcuInboxDevice` input of a found device. */
export function confirmInboxInput(
  integrationId: string,
  address: string,
): { readonly integrationId: string; readonly address: string } {
  return { integrationId, address }
}

/** The `renameCcuDevice` input of a just-paired device: the channels follow as `<name>:<index>`. */
export function pairingRenameInput(
  integrationId: string,
  address: string,
  name: string,
): {
  readonly integrationId: string
  readonly address: string
  readonly name: string
  readonly renameChannels: true
} {
  return { integrationId, address, name: name.trim(), renameChannels: true }
}

/** The name field may be saved: something typed that differs from the current name. */
export function renameReady(draft: string, current: string): boolean {
  const next = draft.trim()
  return next !== '' && next !== current
}

/**
 * What Save does on a found device: rename (when the name changed, then confirm out of the inbox when it
 * is in it), only confirm (the name is unchanged but the device is still in the inbox), or nothing.
 */
export function foundSaveAction(
  draft: string,
  current: string,
  inbox: boolean | null,
): 'rename' | 'confirm' | null {
  if (renameReady(draft, current)) return 'rename'
  return inbox === true ? 'confirm' : null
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

/** The list with `item` added when absent, removed when present; the list itself is never changed. */
export function toggleIn(list: readonly string[], item: string): readonly string[] {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item]
}

/** Whether a link matches every search word in its ends, names or profile. */
export function linkMatches(link: CcuLink, search: string): boolean {
  const words = search
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '')
  if (words.length === 0) return true
  const profile =
    link.profile === null
      ? []
      : link.profile.kind === 'switch'
        ? [link.profile.kind, link.profile.short, link.profile.long]
        : [link.profile.kind]
  const text = [
    link.sender.address,
    link.sender.name ?? '',
    link.sender.deviceName ?? '',
    link.sender.deviceType ?? '',
    link.receiver.address,
    link.receiver.name ?? '',
    link.receiver.deviceName ?? '',
    link.receiver.deviceType ?? '',
    link.name,
    link.description,
    ...profile,
  ]
    .join('\n')
    .toLowerCase()
  return words.every((word) => text.includes(word))
}

export interface DeviceChoice {
  readonly address: string
  readonly label: string
  readonly keys: readonly ProgramKey[]
}

/** The device a channel address belongs to (`ADDR:3` is `ADDR`). */
export function deviceAddressOf(channelAddress: string): string {
  const idx = channelAddress.lastIndexOf(':')
  return idx === -1 ? channelAddress : channelAddress.slice(0, idx)
}

/** The HmIP keys grouped by device, in the order the CCU listed them. */
export function deviceChoices(keys: readonly ProgramKey[]): readonly DeviceChoice[] {
  const grouped = new Map<string, ProgramKey[]>()
  for (const key of keys) {
    grouped.set(key.deviceAddress, [...(grouped.get(key.deviceAddress) ?? []), key])
  }
  return [...grouped.entries()].map(([address, deviceKeys]) => ({
    address,
    label: deviceKeys[0]?.deviceName ?? address,
    keys: deviceKeys,
  }))
}
