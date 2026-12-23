/**
 * terminal-font — the size of the terminal text: its clamped range, the A-/A+ step, and the copy kept on
 * this device. Pure apart from the storage handed in, so the specs run without the host's native module.
 *
 * Default 11 pt: a Menlo cell is about 0.6 of the size wide, so 11 pt gives ~57 columns on a 390 pt portrait
 * phone and ~125 on the 844 pt landscape side (the old 14 pt gave ~46 and ~100). 9 pt is the smallest
 * readable size, 20 pt the largest worth a phone.
 */
export const TERMINAL_FONT = { min: 9, max: 20, step: 1, default: 11 } as const

/** The app id prefixes the key: the host's store is shared by every plugin. */
export const TERMINAL_FONT_STORAGE_KEY = 'net-tools:terminal-font-size'

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return TERMINAL_FONT.default
  return Math.min(TERMINAL_FONT.max, Math.max(TERMINAL_FONT.min, Math.round(size)))
}

/** One A-/A+ step (`-1` / `1`), clamped. */
export function stepFontSize(current: number, direction: -1 | 1): number {
  return clampFontSize(current + direction * TERMINAL_FONT.step)
}

/** A stored value read back; anything that is not a number is the default. */
export function parseFontSize(raw: string | null): number {
  if (raw === null || raw.trim() === '') return TERMINAL_FONT.default
  const value = Number(raw)
  return Number.isFinite(value) ? clampFontSize(value) : TERMINAL_FONT.default
}

export interface FontStorage {
  readonly getItem: (key: string) => Promise<string | null>
  readonly setItem: (key: string, value: string) => Promise<void>
}

/** Called with the failure when storage cannot be read or written; the size still falls back, never throws. */
export type FontStorageFailure = (action: 'read' | 'write', error: unknown) => void

/** Unreadable storage is "the default", never a throw. */
export async function readFontSize(
  storage: FontStorage | null,
  onFailure?: FontStorageFailure,
): Promise<number> {
  if (storage === null) return TERMINAL_FONT.default
  try {
    return parseFontSize(await storage.getItem(TERMINAL_FONT_STORAGE_KEY))
  } catch (error) {
    onFailure?.('read', error)
    return TERMINAL_FONT.default
  }
}

/** Resolves `false` when the size could not be kept (no storage, or it refused). */
export async function writeFontSize(
  storage: FontStorage | null,
  size: number,
  onFailure?: FontStorageFailure,
): Promise<boolean> {
  if (storage === null) return false
  try {
    await storage.setItem(TERMINAL_FONT_STORAGE_KEY, String(clampFontSize(size)))
    return true
  } catch (error) {
    onFailure?.('write', error)
    return false
  }
}

const isFontStorage = (value: unknown): value is FontStorage =>
  typeof value === 'object' &&
  value !== null &&
  'getItem' in value &&
  typeof value.getItem === 'function' &&
  'setItem' in value &&
  typeof value.setItem === 'function'

const defaultOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'default' in value ? value.default : undefined

/**
 * The storage inside a dynamically imported module. The shape depends on the bundler's interop:
 * `{ default: storage }`, the storage itself, or `{ default: { default: storage } }` (a CommonJS
 * module wrapped twice). `null` when none of them has `getItem`.
 */
export function resolveFontStorage(imported: unknown): FontStorage | null {
  const once = defaultOf(imported)
  if (isFontStorage(once)) return once
  if (isFontStorage(imported)) return imported
  const twice = defaultOf(once)
  return isFontStorage(twice) ? twice : null
}

let hostStorage: Promise<FontStorage | null> | null = null
let reportedUnavailable = false

/** Said once, at debug: an absent store is a normal build, not a failure to repeat on every read. */
function reportUnavailable(reason: string): void {
  if (reportedUnavailable) return
  reportedUnavailable = true
  console.debug(`net-tools: terminal font storage unavailable (${reason})`)
}

/** Test seam: forget the loaded storage and the once-only report. */
export function resetHostFontStorage(): void {
  hostStorage = null
  reportedUnavailable = false
}

/** The host's async-storage, loaded on first use; a binary without it just forgets the size. */
export function loadHostFontStorage(
  load: () => Promise<unknown> = () => import('@react-native-async-storage/async-storage'),
): Promise<FontStorage | null> {
  hostStorage ??= load().then(
    (m): FontStorage | null => {
      const storage = resolveFontStorage(m)
      if (storage === null) reportUnavailable('the module has no getItem')
      return storage
    },
    (error: unknown): null => {
      reportUnavailable(error instanceof Error ? error.message : String(error))
      return null
    },
  )
  return hostStorage
}

/** How the text size is changed from the terminal's bar. */
export type FontControl = 'menu' | 'buttons'

/** One menu where the kit has an action sheet; the smaller / larger buttons on a viewer without it. */
export function fontControl(hasActionSheet: boolean): FontControl {
  return hasActionSheet ? 'menu' : 'buttons'
}

