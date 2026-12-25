import { describe, expect, it } from 'vitest'
import {
  FILE_SCREEN_KIT_EXPORTS,
  MULTI_HOST_KIT_EXPORTS,
  supportsFileScreens,
  supportsMultiHost,
} from '../net-gate.js'

const fn = (): void => undefined
const NINE: Record<string, unknown> = {
  useKitStorage: fn,
  SegmentedTabs: fn,
  useKitKeepFrame: fn,
  KIT_WIDE_BREAKPOINT: 720,
  AppSections: fn,
}

describe('the host API 9 gate', () => {
  it('opens the new shell on a viewer that has the API 9 kit', () => {
    expect(supportsMultiHost(NINE)).toBe(true)
  })

  it('keeps the current page on an older viewer (API 5 kit: none of the additions)', () => {
    expect(supportsMultiHost({ AppSections: fn, ScreenToolbar: fn })).toBe(false)
  })

  it.each(MULTI_HOST_KIT_EXPORTS)('refuses when only %s is missing', (name) => {
    const kit = { ...NINE }
    delete kit[name]
    expect(supportsMultiHost(kit)).toBe(false)
  })

  it('refuses an export of the wrong kind rather than crash on it later', () => {
    expect(supportsMultiHost({ ...NINE, KIT_WIDE_BREAKPOINT: 'wide' })).toBe(false)
    expect(supportsMultiHost({ ...NINE, useKitStorage: 3 })).toBe(false)
  })
})

describe('the gate of the file screens', () => {
  const full: Record<string, unknown> = Object.fromEntries(
    FILE_SCREEN_KIT_EXPORTS.map((name) => [name, fn]),
  )
  it('opens on a viewer that can show, share and edit a file', () => {
    expect(supportsFileScreens(full)).toBe(true)
  })
  it.each(FILE_SCREEN_KIT_EXPORTS)('keeps the download on a viewer without %s', (name) => {
    expect(supportsFileScreens({ ...full, [name]: undefined })).toBe(false)
  })
})
