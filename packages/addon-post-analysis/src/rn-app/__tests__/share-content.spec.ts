import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const share = vi.fn<(content: { message: string; title?: string }) => Promise<unknown>>()
vi.mock('react-native', () => ({ Share: { share: (c: { message: string; title?: string }) => share(c) } }))

const { copyText, shareJsonFile, shareText } = await import('../share-content.js')

function stubClipboard(write: (text: string) => Promise<void>): void {
  vi.stubGlobal('navigator', { clipboard: { writeText: write } })
}

beforeEach(() => {
  share.mockReset()
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('document', undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyText', () => {
  it('is false where the host has no clipboard (a phone), true when it wrote', async () => {
    expect(await copyText('a')).toBe(false)
    const write = vi.fn().mockResolvedValue(undefined)
    stubClipboard(write)
    expect(await copyText('a')).toBe(true)
    expect(write).toHaveBeenCalledWith('a')
  })
  it('is false when the write is refused', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    expect(await copyText('a')).toBe(false)
  })
})

describe('shareText', () => {
  it('uses the share sheet', async () => {
    share.mockResolvedValue({})
    expect(await shareText('hello', 'T')).toBe('shared')
    expect(share).toHaveBeenCalledWith({ message: 'hello', title: 'T' })
  })
  it('falls back to the clipboard when there is no share sheet, and says failed when there is neither', async () => {
    share.mockRejectedValue(new Error('unsupported'))
    stubClipboard(() => Promise.resolve())
    expect(await shareText('hello', 'T')).toBe('copied')
    vi.stubGlobal('navigator', {})
    expect(await shareText('hello', 'T')).toBe('failed')
  })
})

describe('shareJsonFile', () => {
  it('saves a real .json through a Blob link on the web', async () => {
    const click = vi.fn()
    const link = { href: '', download: '', click }
    vi.stubGlobal('document', { createElement: () => link })
    const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    expect(await shareJsonFile('a.json', '{}')).toBe('saved')
    expect(link.download).toBe('a.json')
    expect(link.href).toBe('blob:x')
    expect(click).toHaveBeenCalled()
    expect(make).toHaveBeenCalled()
    expect(revoke).toHaveBeenCalledWith('blob:x')
    expect(share).not.toHaveBeenCalled()
  })
  it('shares the JSON as text on a phone, where there is no document', async () => {
    share.mockResolvedValue({})
    expect(await shareJsonFile('a.json', '{"a":1}')).toBe('shared')
    expect(share).toHaveBeenCalledWith({ message: '{"a":1}', title: 'a.json' })
  })
})
