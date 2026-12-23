import { beforeEach, describe, expect, it, vi } from 'vitest'

const shareJsonFile = vi.fn()
const copyText = vi.fn()
vi.mock('../share-content.js', () => ({ shareJsonFile, copyText }))

const kitClipboard = (): { copy(text: string): Promise<boolean> } => ({ copy: async () => true })
const kitShareFile = (): { share(): Promise<'shared'> } => ({ share: async () => 'shared' })
const KitRichText = (): null => null

async function load(kit: Record<string, unknown>): Promise<typeof import('../kit-extras.js')> {
  vi.resetModules()
  vi.doMock('@dominevo/viewer-kit', () => kit)
  return import('../kit-extras.js')
}

/** An older kit: the names resolve to undefined (the mock refuses a name it does not list). */
const ABSENT = {
  useKitClipboard: undefined,
  useKitShareFile: undefined,
  KitRichText: undefined,
  Selector: undefined,
  useKitSendTestCall: undefined,
  MediaGallery: undefined,
  useKitShareMedia: undefined,
}
const FILE = { name: 'a.json', mimeType: 'application/json', text: '{}' }

beforeEach(() => {
  shareJsonFile.mockReset()
  copyText.mockReset()
})

describe('kit-extras with the kit extras', () => {
  it('picks the kit hooks and the rich text', async () => {
    const m = await load({
      useKitClipboard: kitClipboard,
      useKitShareFile: kitShareFile,
      KitRichText,
      Selector: undefined,
      useKitSendTestCall: undefined,
      MediaGallery: undefined,
      useKitShareMedia: undefined,
    })
    expect(m.useClipboard).toBe(kitClipboard)
    expect(m.useShareFile).toBe(kitShareFile)
    expect(m.KitRichText).toBe(KitRichText)
  })
})

describe('kit-extras without the kit extras', () => {
  it('has no rich text and falls back for clipboard and file share', async () => {
    const m = await load(ABSENT)
    expect(m.KitRichText).toBeUndefined()
    expect(m.useClipboard).not.toBe(kitClipboard)
    expect(m.useShareFile).not.toBe(kitShareFile)
    copyText.mockResolvedValue(true)
    await expect(m.useClipboard().copy('x')).resolves.toBe(true)
    expect(copyText).toHaveBeenCalledWith('x')
  })

  it.each([
    ['saved', 'downloaded'],
    ['shared', 'shared'],
    ['copied', 'copied'],
    ['failed', 'failed'],
  ] as const)('maps the old outcome %s to %s', async (old, expected) => {
    const m = await load(ABSENT)
    shareJsonFile.mockResolvedValue(old)
    await expect(m.useShareFile().share(FILE)).resolves.toBe(expected)
    expect(shareJsonFile).toHaveBeenCalledWith('a.json', '{}')
  })
})

describe('kit-extras KitSelector (host API 14)', () => {
  it('is the kit export when present and undefined on an older host (the caller keeps its own list)', async () => {
    const Selector = (): null => null
    expect((await load({ ...ABSENT, Selector })).KitSelector).toBe(Selector)
    expect((await load(ABSENT)).KitSelector).toBeUndefined()
  })
})

describe('kit-extras test call (host API 17)', () => {
  it('uses the kit hook where the viewer has it, and reports the panel off on an older one', async () => {
    const useKitSendTestCall = (): { send(): Promise<never> } => ({
      send: async () => Promise.reject(new Error('unused')),
    })
    const on = await load({ ...ABSENT, useKitSendTestCall })
    expect(on.HAS_TEST_CALL).toBe(true)
    expect(on.useSendTestCall).toBe(useKitSendTestCall)
    const off = await load(ABSENT)
    expect(off.HAS_TEST_CALL).toBe(false)
    expect(off.useSendTestCall).not.toBe(useKitSendTestCall)
  })
})

describe('kit-extras media gallery (host API 19)', () => {
  it('is the kit export when present and undefined on an older host (the caller says so)', async () => {
    const MediaGallery = (): null => null
    expect((await load({ ...ABSENT, MediaGallery })).KitMediaGallery).toBe(MediaGallery)
    expect((await load(ABSENT)).KitMediaGallery).toBeUndefined()
  })

  it('shares media through the kit hook, and fails (never throws) on an older host', async () => {
    const useKitShareMedia = (): { share(): Promise<'shared'> } => ({ share: async () => 'shared' })
    expect((await load({ ...ABSENT, useKitShareMedia })).useShareMedia).toBe(useKitShareMedia)
    const off = await load(ABSENT)
    await expect(off.useShareMedia().share({ url: '/a.jpg' })).resolves.toBe('failed')
  })
})
