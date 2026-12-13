import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'
import {
  applySticky,
  controlOf,
  keySequence,
  keyRowShown,
  TERMINAL_KEY_ROW,
  utf8Bytes,
} from '../terminal-keys.js'

const codes = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0))

describe('the key row', () => {
  it('Esc and Tab are their bytes', () => {
    expect(codes(keySequence('esc'))).toEqual([0x1b])
    expect(codes(keySequence('tab'))).toEqual([0x09])
  })
  it('the arrows are ESC [ A / B / C / D', () => {
    expect(codes(keySequence('up'))).toEqual([0x1b, 0x5b, 0x41])
    expect(codes(keySequence('down'))).toEqual([0x1b, 0x5b, 0x42])
    expect(codes(keySequence('right'))).toEqual([0x1b, 0x5b, 0x43])
    expect(codes(keySequence('left'))).toEqual([0x1b, 0x5b, 0x44])
  })
  it('every key has a label in both languages', () => {
    for (const id of [...TERMINAL_KEY_ROW, 'ctrl']) {
      expect(EN.strings[`net.terminal.key.${id}`]).toBeDefined()
      expect(IT.strings[`net.terminal.key.${id}`]).toBeDefined()
    }
  })
})

describe('Ctrl', () => {
  it('folds a letter into its control byte: Ctrl+C = 0x03, Ctrl+D = 0x04, Ctrl+Z = 0x1a', () => {
    expect(controlOf('c')).toBe('\u0003')
    expect(controlOf('C')).toBe('\u0003')
    expect(controlOf('d')).toBe('\u0004')
    expect(controlOf('z')).toBe('\u001a')
    expect(controlOf('[')).toBe('\u001b')
  })
  it('leaves what it cannot fold', () => {
    expect(controlOf('5')).toBeNull()
    expect(controlOf('ab')).toBeNull()
  })
  it('is sticky for one character: armed it folds the next typed key and lets go', () => {
    expect(applySticky(true, 'c')).toEqual({ data: '\u0003', armed: false })
    expect(applySticky(false, 'c')).toEqual({ data: 'c', armed: false })
  })
  it('lets go on a character it does not fold, which goes through as typed', () => {
    expect(applySticky(true, '5')).toEqual({ data: '5', armed: false })
  })
})

describe('keystroke bytes', () => {
  it('encodes UTF-8 without TextEncoder', () => {
    expect(Array.from(utf8Bytes('a'))).toEqual([0x61])
    expect(Array.from(utf8Bytes('è'))).toEqual([0xc3, 0xa8])
    expect(Array.from(utf8Bytes('€'))).toEqual([0xe2, 0x82, 0xac])
    expect(Array.from(utf8Bytes('😀'))).toEqual([0xf0, 0x9f, 0x98, 0x80])
  })
})

describe('where the key row shows', () => {
  it('a phone shows it, portrait or landscape', () => {
    expect(keyRowShown({ width: 390, height: 844 })).toBe(true)
    expect(keyRowShown({ width: 844, height: 390 })).toBe(true)
  })
  it('a tablet or desktop window (shortest side 768 and up) does not', () => {
    expect(keyRowShown({ width: 1440, height: 900 })).toBe(false)
    expect(keyRowShown({ width: 768, height: 1024 })).toBe(false)
    expect(keyRowShown({ width: 767, height: 1024 })).toBe(true)
  })
})
