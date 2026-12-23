import { describe, expect, it, vi } from 'vitest'
import { DESKTOP_HOLDABLE_KEYS } from '@dominevo/viewer-bridge'
import {
  KeyHold,
  wireKeyHold,
  type KeyHoldContents,
  type KeyHoldWindow,
  type KeyInput,
} from '../role/key-hold'

const key = (over: Partial<KeyInput> & { key: string }): KeyInput => ({
  type: 'keyDown',
  code: '',
  control: true,
  shift: false,
  alt: false,
  meta: false,
  ...over,
})

describe('KeyHold', () => {
  it('gives away nothing until the page says so', () => {
    const hold = new KeyHold('linux')
    expect(hold.keeps(key({ key: 'r' }))).toBe(false)
    expect(hold.keeps(key({ key: 'w' }))).toBe(false)
  })

  it('keeps exactly the declared keys for the page, and answers with what it accepted', () => {
    const hold = new KeyHold('win32')
    expect(hold.declare(['ctrl+r', 'ctrl+w'])).toEqual(['ctrl+r', 'ctrl+w'])
    expect(hold.keeps(key({ key: 'r' }))).toBe(true)
    expect(hold.keeps(key({ key: 'W' }))).toBe(true)
    expect(hold.keeps(key({ key: 'q' }))).toBe(false)
  })

  it('on a layout with no Latin letter on the key, goes by the physical key', () => {
    const hold = new KeyHold('linux')
    hold.declare(['ctrl+r', 'ctrl+w'])
    // Cyrillic: the R key prints "к", the W key prints "ц".
    expect(hold.keeps(key({ key: 'к', code: 'KeyR' }))).toBe(true)
    expect(hold.keeps(key({ key: 'ц', code: 'KeyW' }))).toBe(true)
    expect(hold.keeps(key({ key: 'й', code: 'KeyQ' }))).toBe(false)
    // Not a letter key at all.
    expect(hold.keeps(key({ key: 'F5', code: 'F5' }))).toBe(false)
    expect(hold.keeps(key({ key: '2', code: 'Digit2' }))).toBe(false)
  })

  it('on a Latin layout the printed letter wins over the physical key', () => {
    const hold = new KeyHold('linux')
    hold.declare(['ctrl+w'])
    // AZERTY: "z" is printed on the physical W key, "w" on the physical Z key.
    expect(hold.keeps(key({ key: 'z', code: 'KeyW' }))).toBe(false)
    expect(hold.keeps(key({ key: 'w', code: 'KeyZ' }))).toBe(true)
    // Dvorak: "w" is printed on the physical comma key, "," on the physical W key.
    expect(hold.keeps(key({ key: 'w', code: 'Comma' }))).toBe(true)
    expect(hold.keeps(key({ key: ',', code: 'KeyW' }))).toBe(false)
  })

  it('accepts only the fixed list, whatever the page sends', () => {
    const hold = new KeyHold('linux')
    expect(
      hold.declare(['ctrl+r', 'ctrl+shift+i', 'ctrl+shift+r', 'f11', 'alt+f4', 'cmd+q', 7, null]),
    ).toEqual(['ctrl+r'])
    expect(hold.declare('ctrl+r')).toEqual([])
    expect(hold.declare({ 0: 'ctrl+w', length: 1 })).toEqual([])
    expect([...DESKTOP_HOLDABLE_KEYS].every((k) => /^ctrl\+[a-z]$/.test(k))).toBe(true)
    expect(DESKTOP_HOLDABLE_KEYS).toContain('ctrl+r')
    expect(DESKTOP_HOLDABLE_KEYS).toContain('ctrl+w')
  })

  it('never keeps a key with another modifier: the way out by keyboard stays', () => {
    const hold = new KeyHold('linux')
    hold.declare([...DESKTOP_HOLDABLE_KEYS])
    expect(hold.keeps(key({ key: 'r', shift: true }))).toBe(false)
    expect(hold.keeps(key({ key: 'w', alt: true }))).toBe(false)
    expect(hold.keeps(key({ key: 'w', meta: true }))).toBe(false)
    expect(hold.keeps(key({ key: 'r', control: false }))).toBe(false)
    expect(hold.keeps(key({ key: 'F4', control: false, alt: true }))).toBe(false)
  })

  it('gives nothing away on macOS', () => {
    const hold = new KeyHold('darwin')
    expect(hold.declare(['ctrl+r', 'ctrl+w'])).toEqual([])
    expect(hold.keeps(key({ key: 'r' }))).toBe(false)
    expect(hold.keeps(key({ key: 'r', control: false, meta: true }))).toBe(false)
  })

  it('a new declaration replaces the last one, and an empty one releases', () => {
    const hold = new KeyHold('linux')
    hold.declare(['ctrl+r', 'ctrl+w'])
    hold.declare(['ctrl+w'])
    expect(hold.keeps(key({ key: 'r' }))).toBe(false)
    expect(hold.keeps(key({ key: 'w' }))).toBe(true)
    expect(hold.declare([])).toEqual([])
    expect(hold.keeps(key({ key: 'w' }))).toBe(false)
  })

  it('ends, and says whether there was anything to end', () => {
    const hold = new KeyHold('linux')
    expect(hold.end()).toBe(false)
    hold.declare(['ctrl+w'])
    expect(hold.end()).toBe(true)
    expect(hold.keeps(key({ key: 'w' }))).toBe(false)
  })
})

type Handler = (...args: never[]) => void

function wired(platform: NodeJS.Platform = 'linux') {
  const contentsOn = new Map<string, Handler>()
  const windowOn = new Map<string, Handler>()
  const ignore = vi.fn()
  const state = { focused: true, destroyed: false }
  const contents: KeyHoldContents = {
    on: (event: string, listener: Handler) => contentsOn.set(event, listener),
    setIgnoreMenuShortcuts: ignore,
    isFocused: () => state.focused,
    isDestroyed: () => state.destroyed,
  }
  const window: KeyHoldWindow = {
    on: (event: string, listener: Handler) => windowOn.set(event, listener),
  }
  const log = vi.fn()
  const hold = new KeyHold(platform)
  const declare = wireKeyHold(contents, window, hold, log)
  const press = (input: KeyInput): boolean => {
    ignore.mockClear()
    const event = { preventDefault: vi.fn() }
    ;(contentsOn.get('before-input-event') as (e: unknown, i: KeyInput) => void)(event, input)
    // The shell never swallows the key: it only decides whether the menu may take it.
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(ignore).toHaveBeenCalledTimes(1)
    return ignore.mock.calls[0]?.[0] === true
  }
  const emit = (target: 'contents' | 'window', event: string, ...args: unknown[]): void => {
    const handler = (target === 'contents' ? contentsOn : windowOn).get(event)
    ;(handler as ((...a: unknown[]) => void) | undefined)?.(...args)
  }
  return { declare, press, emit, state, ignore, log, hold }
}

describe('wireKeyHold', () => {
  it('lets the menu take Ctrl+R and Ctrl+W as today while nothing is held', () => {
    const { press } = wired()
    expect(press(key({ key: 'r' }))).toBe(false)
    expect(press(key({ key: 'w' }))).toBe(false)
  })

  it('keeps the menu off a held key, for that key press only', () => {
    const { declare, press } = wired()
    expect(declare(['ctrl+r', 'ctrl+w'])).toEqual(['ctrl+r', 'ctrl+w'])
    expect(press(key({ key: 'r' }))).toBe(true)
    expect(press(key({ key: 'w' }))).toBe(true)
    expect(press(key({ key: 'r', shift: true }))).toBe(false)
    expect(press(key({ key: 'q' }))).toBe(false)
  })

  it('refuses a hold while the page does not have the keyboard', () => {
    const { declare, press, state } = wired()
    state.focused = false
    expect(declare(['ctrl+w'])).toEqual([])
    expect(press(key({ key: 'w' }))).toBe(false)
  })

  it.each([
    ['the page loses focus', 'contents', 'blur', []],
    ['the window loses focus', 'window', 'blur', []],
    ['the renderer crashes', 'contents', 'render-process-gone', []],
    [
      'the page navigates or reloads',
      'contents',
      'did-start-navigation',
      [{ isMainFrame: true, isSameDocument: false }],
    ],
  ] as const)('ends the hold when %s', (_name, target, event, args) => {
    const { declare, press, emit, ignore } = wired()
    declare(['ctrl+w'])
    ignore.mockClear()
    emit(target, event, ...args)
    expect(ignore).toHaveBeenCalledWith(false)
    expect(press(key({ key: 'w' }))).toBe(false)
  })

  it('keeps the hold across a same-document or sub-frame navigation', () => {
    const { declare, press, emit } = wired()
    declare(['ctrl+w'])
    emit('contents', 'did-start-navigation', { isMainFrame: true, isSameDocument: true })
    emit('contents', 'did-start-navigation', { isMainFrame: false, isSameDocument: false })
    expect(press(key({ key: 'w' }))).toBe(true)
  })

  it('does not touch web contents that are already gone', () => {
    const { declare, emit, state, ignore } = wired()
    declare(['ctrl+w'])
    state.destroyed = true
    ignore.mockClear()
    emit('contents', 'render-process-gone')
    expect(ignore).not.toHaveBeenCalled()
  })
})
