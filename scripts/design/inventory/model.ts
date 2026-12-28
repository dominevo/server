/**
 * What the design inventory is made of (planning#1719): one entry for each thing the admin UI lets a
 * person see or do. It is made from the source when it is needed, and never committed.
 */
export const ENTRY_KINDS = [
  'page',
  'menu',
  'tab',
  'dialog',
  'form',
  'action',
  'data',
  'live',
  'widget',
  'part',
  'unknown',
] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

/** What the destinations file names one by one: a page, a tab, a window over the page. */
const UNIT_KINDS: ReadonlySet<EntryKind> = new Set(['page', 'tab', 'dialog'])
export const isUnit = ({ kind }: { readonly kind: EntryKind }): boolean => UNIT_KINDS.has(kind)

export const KIND_NAMES: Readonly<Record<EntryKind, string>> = {
  page: 'Pages',
  menu: 'Menu entries',
  tab: 'Tabs',
  dialog: 'Dialogs, sheets and drawers',
  form: 'Forms',
  action: 'Actions',
  data: 'Information shown',
  live: 'Live content',
  widget: 'Widgets',
  part: 'Parts used on many pages',
  unknown: 'Found, not understood',
}

export interface CodePlace {
  /** From the root of the repository. */
  readonly file: string
  readonly line: number
}

/** `asks` = a confirmation comes first; `no-question` = it removes something and none was seen. */
export type Destructive = 'asks' | 'no-question'

export interface InventoryEntry {
  /** Made of addresses, API names and text keys, so moving or renaming a component keeps it. */
  readonly id: string
  readonly kind: EntryKind
  /** The chapter of the checklist it is in: a slug of `areas.ts`. */
  readonly area: string
  /** The id of the page, tab, dialog or part it is in. `null` = nothing contains it. */
  readonly parent: string | null
  /** In the words of the English catalogue. */
  readonly name: string
  /** What a person can do or see here, in one line. */
  readonly can: string
  readonly where: CodePlace
  /** When it is shown. Absent = always. */
  readonly shownWhen?: readonly string[]
  readonly destructive?: Destructive
  /** The title of the question that comes first. */
  readonly question?: string
  /** The other surfaces that open or contain the same thing. */
  readonly alsoIn?: readonly string[]
  /** Labels of the fields of a form. */
  readonly fields?: readonly string[]
  /** Labels of the things that can be pressed on it, those that ask nothing of the API included. */
  readonly controls?: readonly string[]
  /** Titles of the cards and sections it is divided into. */
  readonly sections?: readonly string[]
  /** Names of the values it shows: `CPU`, `Uptime`. */
  readonly shows?: readonly string[]
  /** Headings of the columns of its tables. */
  readonly columns?: readonly string[]
  /** The API methods behind it. */
  readonly api?: readonly string[]
  /** The addon that brings it. */
  readonly addon?: string
}

export const slugOf = (text: string): string =>
  text
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')

/** `AddDeviceFlowModal` as `Add device flow modal`. */
export function humanize(identifier: string): string {
  const words = identifier
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replaceAll(/[-_.]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((word) => (/^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()))
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
