/**
 * terminal-keys — what the key row and the sticky Ctrl send. A phone keyboard has no Esc, Tab, arrows or
 * Ctrl; each is the byte sequence a terminal expects, and Ctrl folds the NEXT typed character into its
 * control byte (Ctrl+C = 0x03). Pure: the screen only forwards what these return.
 */
export type TerminalKeyId = 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right'

export const TERMINAL_KEY_ROW: readonly TerminalKeyId[] = [
  'esc',
  'tab',
  'up',
  'down',
  'left',
  'right',
]

const SEQUENCES: Readonly<Record<TerminalKeyId, string>> = {
  esc: '\u001b',
  tab: '\t',
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
}

export function keySequence(id: TerminalKeyId): string {
  return SEQUENCES[id]
}

/** The control byte of one typed character, or `null` when Ctrl does nothing to it. */
export function controlOf(char: string): string | null {
  if (char.length !== 1) return null
  const code = char.charCodeAt(0)
  if (char === ' ') return '\u0000'
  // a-z and @ A-Z [ \ ] ^ _ share one fold: the low five bits.
  const upper = code >= 97 && code <= 122 ? code - 32 : code
  if (upper >= 64 && upper <= 95) return String.fromCharCode(upper & 0x1f)
  if (char === '?') return '\u007f'
  return null
}

export interface CtrlInput {
  readonly data: string
  /** Ctrl stays armed only while nothing was typed. */
  readonly armed: boolean
}

/**
 * Sticky Ctrl: armed, the next typed character becomes its control byte and Ctrl lets go. A character
 * Ctrl does not change (a digit, a multi-byte paste) goes through as typed and also lets go.
 */
export function applySticky(armed: boolean, data: string): CtrlInput {
  if (!armed || data.length === 0) return { data, armed }
  return { data: controlOf(data) ?? data, armed: false }
}

/** UTF-8 bytes of a string: `TextEncoder` is not guaranteed in the phone's JS runtime. */
export function utf8Bytes(text: string): Uint8Array {
  const out: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000)
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
  }
  return Uint8Array.from(out)
}

/**
 * The shortest window side from which the viewer treats a screen as a tablet or desktop (its
 * `TABLET_MIN_SIDE`). A plugin cannot import the viewer's constant, so the number is mirrored here.
 */
const WIDE_MIN_SIDE = 768

/** The key row stands in for a soft keyboard: a phone (either orientation) shows it, a wide window has a real one. */
export function keyRowShown(window: { readonly width: number; readonly height: number }): boolean {
  return Math.min(window.width, window.height) < WIDE_MIN_SIDE
}
