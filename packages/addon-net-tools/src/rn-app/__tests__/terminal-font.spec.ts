import { afterEach, describe, expect, it, vi } from 'vitest'
import { EN, IT } from '../i18n/index.js'
import {
  clampFontSize,
  fontControl,
  loadHostFontStorage,
  resetHostFontStorage,
  resolveFontStorage,
  parseFontSize,
  readFontSize,
  stepFontSize,
  TERMINAL_FONT,
  TERMINAL_FONT_STORAGE_KEY,
  writeFontSize,
  type FontStorage,
} from '../terminal-font.js'

function memory(
  initial: Record<string, string> = {},
): FontStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value
    },
  }
}

describe('the terminal font size', () => {
  it('starts smaller than the old 14 pt and fits 80 columns on the 844 pt landscape side', () => {
    expect(TERMINAL_FONT.default).toBeLessThan(14)
    expect(80 * 0.6 * TERMINAL_FONT.default).toBeLessThan(844)
  })
  it('is clamped to 9..20 and whole points', () => {
    expect(clampFontSize(2)).toBe(9)
    expect(clampFontSize(99)).toBe(20)
    expect(clampFontSize(12.4)).toBe(12)
    expect(clampFontSize(Number.NaN)).toBe(TERMINAL_FONT.default)
  })
  it('A- and A+ step by one and stop at the ends', () => {
    expect(stepFontSize(11, 1)).toBe(12)
    expect(stepFontSize(11, -1)).toBe(10)
    expect(stepFontSize(TERMINAL_FONT.max, 1)).toBe(TERMINAL_FONT.max)
    expect(stepFontSize(TERMINAL_FONT.min, -1)).toBe(TERMINAL_FONT.min)
  })
  it('reads a stored value back, clamped; garbage is the default', () => {
    expect(parseFontSize('15')).toBe(15)
    expect(parseFontSize('400')).toBe(20)
    expect(parseFontSize('big')).toBe(TERMINAL_FONT.default)
    expect(parseFontSize(null)).toBe(TERMINAL_FONT.default)
  })
})

describe('keeping the size on the device', () => {
  it('writes under the plugin key and reads it back after a restart', async () => {
    const storage = memory()
    expect(await writeFontSize(storage, 16)).toBe(true)
    expect(storage.data[TERMINAL_FONT_STORAGE_KEY]).toBe('16')
    expect(await readFontSize(storage)).toBe(16)
  })
  it('never stores an out-of-range size', async () => {
    const storage = memory()
    await writeFontSize(storage, 400)
    expect(storage.data[TERMINAL_FONT_STORAGE_KEY]).toBe('20')
  })
  it('no storage, or a storage that throws, is the default and not an error', async () => {
    expect(await readFontSize(null)).toBe(TERMINAL_FONT.default)
    expect(await writeFontSize(null, 12)).toBe(false)
    const broken: FontStorage = {
      getItem: () => Promise.reject(new Error('x')),
      setItem: () => Promise.reject(new Error('x')),
    }
    const failures: string[] = []
    const log = (action: string): void => void failures.push(action)
    expect(await readFontSize(broken, log)).toBe(TERMINAL_FONT.default)
    expect(await writeFontSize(broken, 12, log)).toBe(false)
    expect(failures).toEqual(['read', 'write'])
  })
  it('the A-/A+ labels exist in both languages', () => {
    for (const id of ['smaller', 'larger']) {
      expect(EN.strings[`net.terminal.font.${id}`]).toBeDefined()
      expect(IT.strings[`net.terminal.font.${id}`]).toBeDefined()
    }
  })
})

describe('the host storage, whatever shape the dynamic import gives', () => {
  afterEach(() => {
    resetHostFontStorage()
    vi.restoreAllMocks()
  })
  const store = memory()

  it('resolves { default: storage }, the storage itself, and { default: { default: storage } }', () => {
    expect(resolveFontStorage({ default: store })).toBe(store)
    expect(resolveFontStorage(store)).toBe(store)
    expect(resolveFontStorage({ default: { default: store } })).toBe(store)
  })

  it('is unavailable when no shape has getItem, and says so once at debug', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(resolveFontStorage({ default: { getItem: 1 } })).toBeNull()
    expect(resolveFontStorage(undefined)).toBeNull()
    expect(await loadHostFontStorage(async () => ({ default: {} }))).toBeNull()
    expect(await loadHostFontStorage(async () => ({}))).toBeNull()
    expect(debug).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('the text size control', () => {
  it('is one menu where the viewer has an action sheet, and the two buttons where it has none', () => {
    expect(fontControl(true)).toBe('menu')
    expect(fontControl(false)).toBe('buttons')
  })
})

