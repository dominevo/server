/**
 * media-player-keys — the keyboard of the player on a computer: which key does what, when a key
 * is not the player's to take (a text field, an open sheet, a browser shortcut), and the volume
 * steps. Pure: `use-desktop-player` wires it to the page.
 */

export const KEY_SEEK_MS = 10_000
export const KEY_SEEK_LONG_MS = 60_000
export const KEY_VOLUME_STEP = 0.1

export type PlayerKeyAction =
  | { readonly kind: 'toggle' }
  | { readonly kind: 'seek'; readonly deltaMs: number }
  | { readonly kind: 'volume'; readonly delta: number }
  | { readonly kind: 'mute' }
  | { readonly kind: 'fullscreen' }
  | { readonly kind: 'subtitles' }
  | { readonly kind: 'next' }
  | { readonly kind: 'exit' }

/** What a key press carries, read off the browser event. */
export interface PlayerKeyInput {
  readonly key: string
  readonly shift: boolean
  /** Ctrl, Alt or the system key is held: a shortcut of the browser or the system. */
  readonly modified: boolean
  /** The focus is in a text field. */
  readonly typing: boolean
  /** The focus is inside a dialog or a sheet, or one is open over the player. */
  readonly inDialog: boolean
  /** The focus is on a button or a link: Space is that control's own press. */
  readonly onControl: boolean
}

export interface PlayerKeyContext {
  /** One of the player's own sheets is open. */
  readonly sheetOpen: boolean
  readonly locked: boolean
}

/** The action a key press asks for, or `null` when the key is not the player's. */
export function playerKeyAction(
  input: PlayerKeyInput,
  context: PlayerKeyContext,
): PlayerKeyAction | null {
  if (input.typing || input.inDialog || input.modified) return null
  if (context.sheetOpen || context.locked) return null
  // Taking Space here as well would act twice: the focused control is pressed by it anyway.
  if (input.onControl && input.key === ' ') return null
  switch (input.key.length === 1 ? input.key.toLowerCase() : input.key) {
    case ' ':
      return { kind: 'toggle' }
    case 'ArrowLeft':
      return { kind: 'seek', deltaMs: input.shift ? -KEY_SEEK_LONG_MS : -KEY_SEEK_MS }
    case 'ArrowRight':
      return { kind: 'seek', deltaMs: input.shift ? KEY_SEEK_LONG_MS : KEY_SEEK_MS }
    case 'ArrowUp':
      return { kind: 'volume', delta: KEY_VOLUME_STEP }
    case 'ArrowDown':
      return { kind: 'volume', delta: -KEY_VOLUME_STEP }
    case 'm':
      return { kind: 'mute' }
    case 'f':
      return { kind: 'fullscreen' }
    case 's':
      return { kind: 'subtitles' }
    case 'n':
      return { kind: 'next' }
    case 'Escape':
      return { kind: 'exit' }
    default:
      return null
  }
}

/** The part of a focused element the typing test reads. */
export interface KeyTarget {
  readonly tagName: string
  readonly isContentEditable: boolean
}

const TYPING_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/** Whether the focused element takes text, so a key belongs to it. */
export function isTypingTarget(target: KeyTarget | null): boolean {
  if (target === null) return false
  return target.isContentEditable || TYPING_TAGS.has(target.tagName.toUpperCase())
}

/** The part of a focused element the control test reads. */
export interface ControlTarget {
  readonly tagName: string
  readonly role: string | null
}

const CONTROL_TAGS: ReadonlySet<string> = new Set(['BUTTON', 'A', 'SUMMARY'])
const CONTROL_ROLES: ReadonlySet<string> = new Set(['button', 'link', 'switch', 'menuitem', 'tab'])

/** Whether the focused element is a control Space presses. */
export function isControlTarget(target: ControlTarget | null): boolean {
  if (target === null) return false
  return (
    CONTROL_TAGS.has(target.tagName.toUpperCase()) ||
    (target.role !== null && CONTROL_ROLES.has(target.role))
  )
}

/** The level after one step, kept inside 0..1 and free of float drift. */
export function volumeAfterStep(level: number, delta: number): number {
  return Math.min(1, Math.max(0, Math.round((level + delta) * 100) / 100))
}

export type VolumeIcon = 'volume-x' | 'volume-1' | 'volume-2'

export function volumeIcon(level: number, muted: boolean): VolumeIcon {
  if (muted || level <= 0) return 'volume-x'
  return level < 0.5 ? 'volume-1' : 'volume-2'
}

/** One row of the keys panel: what it does (a text key) and the keys drawn beside it. */
export interface PlayerKeyRow {
  readonly id: string
  readonly label: string
  /** A key cap is a glyph, or a text key when the name is a word (`Space`, `Shift`). */
  readonly caps: readonly PlayerKeyCap[]
}

export type PlayerKeyCap =
  | { readonly glyph: string }
  | { readonly word: 'media.keys.space' | 'media.keys.shift' }

export const PLAYER_KEYS: readonly PlayerKeyRow[] = [
  { id: 'toggle', label: 'media.keys.toggle', caps: [{ word: 'media.keys.space' }] },
  { id: 'seek', label: 'media.keys.seek', caps: [{ glyph: '←' }, { glyph: '→' }] },
  {
    id: 'seekLong',
    label: 'media.keys.seekLong',
    caps: [{ word: 'media.keys.shift' }, { glyph: '←' }, { glyph: '→' }],
  },
  { id: 'volume', label: 'media.keys.volume', caps: [{ glyph: '↑' }, { glyph: '↓' }] },
  { id: 'mute', label: 'media.keys.mute', caps: [{ glyph: 'M' }] },
  { id: 'fullscreen', label: 'media.keys.fullscreen', caps: [{ glyph: 'F' }] },
  { id: 'subtitles', label: 'media.keys.subtitles', caps: [{ glyph: 'S' }] },
  { id: 'next', label: 'media.keys.next', caps: [{ glyph: 'N' }] },
  { id: 'exit', label: 'media.keys.exit', caps: [{ glyph: 'Esc' }] },
]

/** What the keys reach in the player. */
export interface PlayerKeyHands {
  /** There is no picture to control: only leaving is a key's to do. */
  readonly refused: boolean
  readonly leave: () => void
  /** A key was pressed: the controls show, as for a touch. */
  readonly woke: () => void
  readonly toggle: () => void
  readonly seekBy: (deltaMs: number) => void
  readonly volumeBy: (delta: number) => void
  readonly mute: () => void
  readonly subtitles: () => void
  readonly next: () => void
  /** Escape: closes what is open, innermost first, and the player last. */
  readonly exit: () => void
}

/** Does what a key asks. Full screen is the browser's own to enter, on the key event itself. */
export function runPlayerKey(action: PlayerKeyAction, hands: PlayerKeyHands): void {
  if (hands.refused) {
    if (action.kind === 'exit') hands.leave()
    return
  }
  hands.woke()
  switch (action.kind) {
    case 'toggle':
      return hands.toggle()
    case 'seek':
      return hands.seekBy(action.deltaMs)
    case 'volume':
      return hands.volumeBy(action.delta)
    case 'mute':
      return hands.mute()
    case 'subtitles':
      return hands.subtitles()
    case 'next':
      return hands.next()
    case 'exit':
      return hands.exit()
    case 'fullscreen':
      return
  }
}
