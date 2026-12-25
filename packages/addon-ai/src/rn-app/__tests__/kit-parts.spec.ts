/** A host that lacks a piece the app was built against fails at load with its name, never a blank screen. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { kit } from './host-stubs/fake-host.js'

afterEach(() => {
  vi.doUnmock('@dominevo/viewer-kit')
  vi.resetModules()
})

describe('kit-parts', () => {
  it('names the piece the host lacks', async () => {
    vi.resetModules()
    vi.doMock('@dominevo/viewer-kit', () => ({ ...kit, useKitAi: undefined }))
    await expect(import('../kit-parts.js')).rejects.toThrow(
      'does not provide useKitAi (host API 29)',
    )
  })
})
