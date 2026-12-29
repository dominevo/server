/** A host that lacks a piece the app was built against fails at load with its name, never a blank screen. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEEPS, kit } from './host-stubs/fake-host.js'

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

  it.each([
    ['says nothing of it', {}, false],
    ['says it does not', { KIT_FILES_END_WITH_PERSON: false }, false],
    ['says something else', { KIT_FILES_END_WITH_PERSON: 'yes' }, false],
    ['deletes them', KEEPS, true],
  ])('chats are kept only by a viewer that deletes files with their person: one that %s', async (_name, said, kept) => {
    vi.resetModules()
    vi.doMock('@dominevo/viewer-kit', () => ({ ...kit, ...said }))
    expect((await import('../kit-parts.js')).PAST !== null).toBe(kept)
  })
  it.each([
    ['does not have them', {}, false],
    ['has something else by that name', { useKitImages: true }, false],
    ['has them', { useKitImages: () => ({ sources: [] }) }, true],
  ])('the photos of a viewer that %s', async (_name, said, there) => {
    vi.resetModules()
    vi.doMock('@dominevo/viewer-kit', () => ({ ...kit, ...said }))
    expect((await import('../kit-parts.js')).useKitPhotos() !== null).toBe(there)
  })
})
