/** A host that lacks a piece the app was built against fails at load with its name, never a blank screen. */
import { afterEach, describe, expect, it, vi } from 'vitest'

const COMPLETE = {
  Row: () => null,
  SCREEN_GUTTER: 16,
  useKitWalkie: () => null,
  useKitOpenHostScreen: () => null,
  useKitCatalog: () => null,
}

afterEach(() => {
  vi.doUnmock('@dominevo/viewer-kit')
  vi.resetModules()
})

describe('kit-parts', () => {
  it('loads when the host provides every piece', async () => {
    vi.resetModules()
    vi.doMock('@dominevo/viewer-kit', () => COMPLETE)
    const parts = await import('../kit-parts.js')
    expect(parts.SCREEN_GUTTER).toBe(16)
  })

  for (const missing of Object.keys(COMPLETE)) {
    it(`names ${missing} when the host lacks it`, async () => {
      vi.resetModules()
      vi.doMock('@dominevo/viewer-kit', () => ({ ...COMPLETE, [missing]: undefined }))
      await expect(import('../kit-parts.js')).rejects.toThrow(
        `the viewer does not provide ${missing} (host API 25)`,
      )
    })
  }
})
