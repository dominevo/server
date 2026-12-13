/**
 * terminal-bridge — the messages between the app and the terminal document (the page that runs xterm, in
 * a WebView on the phone and a sandboxed frame on the web). The app owns the socket; the document only
 * draws bytes and reports typing and size, so one document serves both and the protocol client stays
 * testable. Messages are JSON strings; terminal bytes cross as base64.
 */
import { z } from 'zod'
import { TERMINAL_FONT } from './terminal-font.js'

export interface TerminalTheme {
  readonly background: string
  readonly foreground: string
  readonly cursor: string
  readonly selection: string
}

/** App → document. */
export type HostMessage =
  | {
      readonly t: 'init'
      readonly theme: TerminalTheme
      readonly fontSize: number
      /** The bounds a pinch stays inside. */
      readonly fontMin: number
      readonly fontMax: number
    }
  /** The text size changed from the app (A-/A+): the page applies it and refits, which reports the new grid. */
  | { readonly t: 'font'; readonly size: number }
  | { readonly t: 'out'; readonly b64: string }
  | { readonly t: 'clear' }
  | { readonly t: 'focus' }

const Dimension = z.number().int().min(1)

/** Document → app. */
const DocMessageSchema = z.discriminatedUnion('t', [
  /** The page is loaded and waits for `init`. */
  z.object({ t: z.literal('hello') }),
  z.object({ t: z.literal('ready'), cols: Dimension, rows: Dimension }),
  z.object({ t: z.literal('data'), d: z.string() }),
  z.object({ t: z.literal('resize'), cols: Dimension, rows: Dimension }),
  /** A pinch ended on this size; the app keeps it. */
  z.object({
    t: z.literal('font'),
    size: z.number().int().min(TERMINAL_FONT.min).max(TERMINAL_FONT.max),
  }),
])
export type DocMessage = z.infer<typeof DocMessageSchema>

export function encodeHostMessage(message: HostMessage): string {
  return JSON.stringify(message)
}

/** A document message; `null` for anything that is not one (the page is untrusted input). */
export function parseDocMessage(raw: unknown): DocMessage | null {
  if (typeof raw !== 'string') return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = DocMessageSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64 of bytes without `btoa` (it takes strings and is not in every runtime). */
export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const n = (a << 16) | (b << 8) | c
    out += B64[(n >> 18) & 63] ?? ''
    out += B64[(n >> 12) & 63] ?? ''
    out += i + 1 < bytes.length ? (B64[(n >> 6) & 63] ?? '') : '='
    out += i + 2 < bytes.length ? (B64[n & 63] ?? '') : '='
  }
  return out
}
