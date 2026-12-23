import { describe, expect, it, vi } from 'vitest'
import {
  isControlTarget,
  isTypingTarget,
  PLAYER_KEYS,
  playerKeyAction,
  volumeAfterStep,
  volumeIcon,
  type PlayerKeyInput,
} from '../media-player-keys.js'
import { createTapResolver } from '../media-player-gestures.js'

const FREE = { sheetOpen: false, locked: false }
const key = (k: string, over: Partial<PlayerKeyInput> = {}): PlayerKeyInput => ({
  key: k,
  shift: false,
  modified: false,
  typing: false,
  inDialog: false,
  onControl: false,
  ...over,
})

describe('playerKeyAction', () => {
  it('Space pauses and resumes', () => {
    expect(playerKeyAction(key(' '), FREE)).toEqual({ kind: 'toggle' })
  })

  it('the arrows move 10 seconds, with Shift one minute', () => {
    expect(playerKeyAction(key('ArrowLeft'), FREE)).toEqual({ kind: 'seek', deltaMs: -10_000 })
    expect(playerKeyAction(key('ArrowRight'), FREE)).toEqual({ kind: 'seek', deltaMs: 10_000 })
    expect(playerKeyAction(key('ArrowLeft', { shift: true }), FREE)).toEqual({
      kind: 'seek',
      deltaMs: -60_000,
    })
    expect(playerKeyAction(key('ArrowRight', { shift: true }), FREE)).toEqual({
      kind: 'seek',
      deltaMs: 60_000,
    })
  })

  it('up and down change the volume', () => {
    expect(playerKeyAction(key('ArrowUp'), FREE)).toEqual({ kind: 'volume', delta: 0.1 })
    expect(playerKeyAction(key('ArrowDown'), FREE)).toEqual({ kind: 'volume', delta: -0.1 })
  })

  it('the letters work in either case', () => {
    expect(playerKeyAction(key('f'), FREE)).toEqual({ kind: 'fullscreen' })
    expect(playerKeyAction(key('F'), FREE)).toEqual({ kind: 'fullscreen' })
    expect(playerKeyAction(key('m'), FREE)).toEqual({ kind: 'mute' })
    expect(playerKeyAction(key('n'), FREE)).toEqual({ kind: 'next' })
    expect(playerKeyAction(key('s'), FREE)).toEqual({ kind: 'subtitles' })
    expect(playerKeyAction(key('Escape'), FREE)).toEqual({ kind: 'exit' })
  })

  it('a key no row names does nothing', () => {
    expect(playerKeyAction(key('q'), FREE)).toBeNull()
    expect(playerKeyAction(key('Enter'), FREE)).toBeNull()
  })

  it("Space on a focused button is that button's press, not play / pause as well", () => {
    expect(playerKeyAction(key(' ', { onControl: true }), FREE)).toBeNull()
    expect(playerKeyAction(key('ArrowLeft', { onControl: true }), FREE)).not.toBeNull()
    expect(playerKeyAction(key('Escape', { onControl: true }), FREE)).toEqual({ kind: 'exit' })
    expect(isControlTarget({ tagName: 'button', role: null })).toBe(true)
    expect(isControlTarget({ tagName: 'DIV', role: 'button' })).toBe(true)
    expect(isControlTarget({ tagName: 'DIV', role: null })).toBe(false)
    expect(isControlTarget(null)).toBe(false)
  })
  it('nothing fires while the person types in a field', () => {
    expect(playerKeyAction(key(' ', { typing: true }), FREE)).toBeNull()
    expect(playerKeyAction(key('s', { typing: true }), FREE)).toBeNull()
    expect(playerKeyAction(key('Escape', { typing: true }), FREE)).toBeNull()
  })

  it('nothing fires while a sheet is open or holds the focus', () => {
    expect(playerKeyAction(key(' '), { sheetOpen: true, locked: false })).toBeNull()
    expect(playerKeyAction(key('Escape'), { sheetOpen: true, locked: false })).toBeNull()
    expect(playerKeyAction(key('ArrowLeft', { inDialog: true }), FREE)).toBeNull()
  })

  it('a browser or system shortcut is left alone', () => {
    expect(playerKeyAction(key('f', { modified: true }), FREE)).toBeNull()
    expect(playerKeyAction(key('ArrowLeft', { modified: true }), FREE)).toBeNull()
  })

  it('a locked screen ignores the keys', () => {
    expect(playerKeyAction(key(' '), { sheetOpen: false, locked: true })).toBeNull()
  })
})

describe('isTypingTarget', () => {
  it('knows a text field from the page', () => {
    expect(isTypingTarget({ tagName: 'INPUT', isContentEditable: false })).toBe(true)
    expect(isTypingTarget({ tagName: 'textarea', isContentEditable: false })).toBe(true)
    expect(isTypingTarget({ tagName: 'SELECT', isContentEditable: false })).toBe(true)
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true)
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: false })).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })
})

describe('volume', () => {
  it('steps inside 0..1 without drifting', () => {
    expect(volumeAfterStep(0.5, 0.1)).toBe(0.6)
    expect(volumeAfterStep(0.3, -0.1)).toBe(0.2)
    expect(volumeAfterStep(0.95, 0.1)).toBe(1)
    expect(volumeAfterStep(0.05, -0.1)).toBe(0)
  })

  it('draws the glyph of the level', () => {
    expect(volumeIcon(0.8, false)).toBe('volume-2')
    expect(volumeIcon(0.3, false)).toBe('volume-1')
    expect(volumeIcon(0, false)).toBe('volume-x')
    expect(volumeIcon(0.8, true)).toBe('volume-x')
  })
})

describe('the keys panel', () => {
  it('lists every key the player answers to', () => {
    expect(PLAYER_KEYS.map((row) => row.id)).toEqual([
      'toggle',
      'seek',
      'seekLong',
      'volume',
      'mute',
      'fullscreen',
      'subtitles',
      'next',
      'exit',
    ])
  })
})

describe('a double click with a pointer', () => {
  it('is one double, not a seek and not two singles', () => {
    vi.useFakeTimers()
    const onSingle = vi.fn()
    const onSeek = vi.fn()
    const onDouble = vi.fn()
    const resolver = createTapResolver({ onSingle, onSeek, onDouble, windowMs: 200 })
    resolver.tap(900, 1000)
    resolver.tap(900, 1000)
    vi.advanceTimersByTime(500)
    expect(onDouble).toHaveBeenCalledTimes(1)
    expect(onSeek).not.toHaveBeenCalled()
    expect(onSingle).not.toHaveBeenCalled()
    resolver.tap(100, 1000)
    vi.advanceTimersByTime(500)
    expect(onSingle).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
