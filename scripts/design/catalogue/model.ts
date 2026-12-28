/**
 * The entries of the design catalogue (planning#1716): one per thing a widget can look like, on every
 * system Dominevo draws widgets on. Everything here is data; the pictures are made by the code itself.
 */

export type SystemId = 'dashboard' | 'iphone' | 'watch' | 'android' | 'notification'

export interface SystemInfo {
  readonly id: SystemId
  readonly name: string
  readonly about: string
  /** Said in place of the entries of a system that has none. */
  readonly whenEmpty?: string
}

export const SYSTEMS: readonly SystemInfo[] = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    about: 'The widgets of a dashboard page, in the browser and in the app.',
  },
  {
    id: 'iphone',
    name: 'iPhone',
    about: 'The Home Screen, the Lock Screen and the Live Activities.',
  },
  {
    id: 'watch',
    name: 'Watch',
    about: 'The complications of a watch face, and the notification on the wrist.',
  },
  {
    id: 'android',
    name: 'Android',
    about: 'The Home Screen of an Android phone.',
    whenEmpty: 'The Android app has no widget in the code yet.',
  },
  {
    id: 'notification',
    name: 'Expanded notification',
    about: 'What an iPhone shows when a notification is held down.',
  },
]

/**
 * - `choose`: a person can pick it today.
 * - `placed`: only on pages made before there were styles; nobody can add it any more.
 * - `limit`: the same widget at an edge: no value, a minimum, a narrow watch, a very large text.
 */
export type Use = 'choose' | 'placed' | 'limit'

export type Look = 'dark' | 'light' | 'any'

export interface Picture {
  readonly look: Look
  /** Under the pictures directory of its source, without `.png`. */
  readonly name: string
}

export interface CatalogueEntry {
  /** Stable: it is the address of the entry in the site. */
  readonly id: string
  readonly system: SystemId
  readonly widget: string
  readonly widgetName: string
  /** The heading it stands under, inside its widget. */
  readonly group: string
  readonly name: string
  readonly use: Use
  /** One picture that holds several of them side by side. */
  readonly sheet: boolean
  readonly pictures: readonly Picture[]
}

/** `Record<string, …>` in the order it is written. */
export const entriesOf = <T>(
  record: Readonly<Record<string, T>>,
): readonly (readonly [string, T])[] => Object.entries(record)

export function duplicatesIn(ids: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) twice.add(id)
    seen.add(id)
  }
  return [...twice]
}
