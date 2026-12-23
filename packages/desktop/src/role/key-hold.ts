/**
 * Keys the page keeps for itself: a terminal needs Ctrl+R and Ctrl+W, which the
 * window's menu otherwise takes (reload, close) on Windows and Linux.
 *
 * The page declares the keys through the bridge (`holdKeys`); the shell keeps the
 * menu off exactly those key presses and nothing else. What makes this safe:
 *  - only the fixed list `DESKTOP_HOLDABLE_KEYS` (Ctrl + one letter, no other
 *    modifier) can be held, so Ctrl+Shift+R, Alt+F4 and F11 always work;
 *  - on macOS nothing is held: the menu takes Cmd shortcuts there, and those are
 *    never given away;
 *  - the hold ends by itself when the page navigates, reloads, crashes or loses
 *    the keyboard, and it is refused while the page does not have the keyboard;
 *  - the shell never swallows a key. The window's close button and the menu items
 *    chosen by mouse are untouched.
 *
 * No Electron import: the web contents and the window are the narrow shapes below.
 */
import { DESKTOP_HOLDABLE_KEYS, type DesktopHoldableKey } from '@dominevo/viewer-bridge'

/** The part of Electron's `Input` (of `before-input-event`) read here. */
export interface KeyInput {
  readonly type: string
  readonly key: string
  /** The physical key (`KeyR`), whatever the layout prints on it. */
  readonly code: string
  readonly control: boolean
  readonly shift: boolean
  readonly alt: boolean
  readonly meta: boolean
}

function isHoldableKey(value: unknown): value is DesktopHoldableKey {
  return DESKTOP_HOLDABLE_KEYS.some((key) => key === value)
}

const LATIN_LETTER = /^[a-z]$/i
const LETTER_CODE = /^Key([A-Z])$/
/** One character outside ASCII: a letter of another script, never a named key such as `F5`. */
const NON_ASCII_CHARACTER = /^[\u0080-\u{10ffff}]$/u

/**
 * The letter a key press stands for. The layout's own letter wins, so AZERTY and
 * Dvorak keep the letter printed on the key; a layout with no Latin letter on
 * that key (Cyrillic, Greek, Hebrew) falls back to the physical key, which is
 * what the menu's accelerators and a terminal both go by there. A key that
 * prints an ASCII character which is not a letter (Dvorak's comma on the
 * physical W key) is that character and nothing else.
 */
export function letterOf(input: KeyInput): string | null {
  if (LATIN_LETTER.test(input.key)) return input.key.toLowerCase()
  if (!NON_ASCII_CHARACTER.test(input.key)) return null
  const physical = LETTER_CODE.exec(input.code)?.[1]
  return physical === undefined ? null : physical.toLowerCase()
}

export class KeyHold {
  private held: ReadonlySet<string> = new Set()

  constructor(private readonly platform: NodeJS.Platform) {}

  /** Replace the held keys with the page's list; answers what was accepted. An empty list releases. */
  declare(raw: unknown): readonly DesktopHoldableKey[] {
    const accepted =
      this.platform === 'darwin' || !Array.isArray(raw) ? [] : raw.filter(isHoldableKey)
    const unique = [...new Set(accepted)]
    this.held = new Set(unique)
    return unique
  }

  /** Drop the hold; true when something was held. */
  end(): boolean {
    const had = this.held.size > 0
    this.held = new Set()
    return had
  }

  /** Whether this key press is the page's: the menu must not take it. */
  keeps(input: KeyInput): boolean {
    if (this.held.size === 0) return false
    if (!input.control || input.shift || input.alt || input.meta) return false
    const letter = letterOf(input)
    return letter !== null && this.held.has(`ctrl+${letter}`)
  }
}

export interface KeyHoldNavigation {
  readonly isMainFrame: boolean
  readonly isSameDocument: boolean
}

/** A listener of any shape; each event's arguments are named where it is registered. */
export type KeyHoldListener = (...args: never[]) => void

/** The part of the window's web contents used here. */
export interface KeyHoldContents {
  on(event: string, listener: KeyHoldListener): unknown
  setIgnoreMenuShortcuts(ignore: boolean): void
  isFocused(): boolean
  isDestroyed(): boolean
}

export interface KeyHoldWindow {
  on(event: string, listener: KeyHoldListener): unknown
}

export type KeyHoldDeclare = (raw: unknown) => readonly DesktopHoldableKey[]

/**
 * Apply a hold to one window. Returns the function the bridge handler calls with
 * the page's list.
 */
export function wireKeyHold(
  contents: KeyHoldContents,
  window: KeyHoldWindow,
  hold: KeyHold,
  log: (message: string) => void,
): KeyHoldDeclare {
  const end = (why: string): void => {
    const had = hold.end()
    if (contents.isDestroyed()) return
    contents.setIgnoreMenuShortcuts(false)
    if (had) log(`[viewer] held keys released (${why})`)
  }
  // Decided per key press, right before the menu would look at it; the key itself
  // always goes on to the page.
  contents.on('before-input-event', (_event: unknown, input: KeyInput) => {
    contents.setIgnoreMenuShortcuts(hold.keeps(input))
  })
  contents.on('did-start-navigation', (details: KeyHoldNavigation) => {
    if (details.isMainFrame && !details.isSameDocument) end('navigation')
  })
  contents.on('render-process-gone', () => end('renderer gone'))
  contents.on('blur', () => end('focus lost'))
  window.on('blur', () => end('focus lost'))
  return (raw) => {
    if (contents.isDestroyed() || !contents.isFocused()) {
      hold.end()
      return []
    }
    const accepted = hold.declare(raw)
    log(`[viewer] held keys: ${accepted.length === 0 ? 'none' : accepted.join(' ')}`)
    return accepted
  }
}
