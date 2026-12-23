import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { TERMINAL_DOC_SCRIPT, TERMINAL_SHORTCUT_SOURCE } from '../terminal-document.js'

interface Key {
  readonly type?: string
  readonly key: string
  readonly ctrlKey?: boolean
  readonly shiftKey?: boolean
  readonly metaKey?: boolean
  readonly altKey?: boolean
}
const shortcutOf: (e: Key, mac: boolean) => string = runInNewContext(
  `${TERMINAL_SHORTCUT_SOURCE}; shortcutOf`,
)
const down = (key: Omit<Key, 'type'>): Key => ({ type: 'keydown', ...key })

describe('the terminal shortcuts', () => {
  it('Ctrl+C always goes to the shell: it interrupts, with or without a selection', () => {
    expect(shortcutOf(down({ key: 'c', ctrlKey: true }), false)).toBe('pass')
    expect(shortcutOf(down({ key: 'c', ctrlKey: true }), true)).toBe('pass')
  })
  it('Ctrl+Shift+C copies on Windows and Linux', () => {
    expect(shortcutOf(down({ key: 'C', ctrlKey: true, shiftKey: true }), false)).toBe('copy')
  })
  it('Cmd+C copies on a Mac, where Ctrl+Shift+C stays with the shell', () => {
    expect(shortcutOf(down({ key: 'c', metaKey: true }), true)).toBe('copy')
    expect(shortcutOf(down({ key: 'C', ctrlKey: true, shiftKey: true }), true)).toBe('pass')
  })
  it('acts once, on the key going down', () => {
    expect(shortcutOf({ type: 'keyup', key: 'C', ctrlKey: true, shiftKey: true }, false)).toBe(
      'pass',
    )
  })
  it('leaves every other key alone', () => {
    expect(shortcutOf(down({ key: 'v', ctrlKey: true }), false)).toBe('pass')
    expect(shortcutOf(down({ key: 'c' }), false)).toBe('pass')
    expect(shortcutOf(down({ key: 'c', ctrlKey: true, altKey: true, shiftKey: true }), false)).toBe(
      'pass',
    )
  })
  it('is the function the page runs', () => {
    expect(TERMINAL_DOC_SCRIPT).toContain(TERMINAL_SHORTCUT_SOURCE)
  })
})
