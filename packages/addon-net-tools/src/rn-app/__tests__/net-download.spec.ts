import { describe, expect, it } from 'vitest'
import { isLargeDownload, LARGE_DOWNLOAD_BYTES, mimeOf } from '../net-download.js'

describe('a large download', () => {
  it('is one above 500 MB; an unknown size is not called large', () => {
    expect(LARGE_DOWNLOAD_BYTES).toBe(500 * 1024 * 1024)
    expect(isLargeDownload(LARGE_DOWNLOAD_BYTES)).toBe(false)
    expect(isLargeDownload(LARGE_DOWNLOAD_BYTES + 1)).toBe(true)
    expect(isLargeDownload(null)).toBe(false)
  })
})

describe('the mime of a file name', () => {
  it('is read from the extension, whatever its case', () => {
    expect(mimeOf('photo.JPG')).toBe('image/jpeg')
    expect(mimeOf('notes.txt')).toBe('text/plain')
    expect(mimeOf('a.b.pdf')).toBe('application/pdf')
  })
  it('is the generic byte type for an unknown or missing extension', () => {
    expect(mimeOf('Makefile')).toBe('application/octet-stream')
    expect(mimeOf('archive.xyz')).toBe('application/octet-stream')
    expect(mimeOf('.bashrc')).toBe('application/octet-stream')
  })
})
