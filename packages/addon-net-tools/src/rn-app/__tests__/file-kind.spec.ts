import { describe, expect, it } from 'vitest'
import { canEditByName, fileKindOf, looksLikeText, previewPlan } from '../file-kind.js'
import { EDIT_MAX_BYTES, IMAGE_MAX_BYTES, PDF_MAX_BYTES } from '../file-limits.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('what a file is, by its name', () => {
  it.each([
    ['server.log', 'text'],
    ['config.YML', 'text'],
    ['main.ts', 'text'],
    ['Dockerfile', 'text'],
    ['.env', 'text'],
    ['.bashrc', 'text'],
    ['status.html', 'markup'],
    ['logo.svg', 'markup'],
    ['IMG_0412.jpg', 'image'],
    ['spiaggia.mp4', 'video'],
    ['nota.m4a', 'audio'],
    ['itinerario.pdf', 'pdf'],
    ['archivio.tar.gz', 'archive'],
    ['lettera.docx', 'document'],
    ['setup.exe', 'program'],
    ['data', 'unknown'],
    ['thing.qqq', 'unknown'],
    ['ends.', 'unknown'],
  ])('%s is %s', (name, kind) => {
    expect(fileKindOf(name)).toBe(kind)
  })
})

describe('how a file opens', () => {
  it('text opens whatever its size, and only a log follows its end', () => {
    expect(previewPlan('server.log', 48 * 1024 * 1024)).toEqual({
      view: 'text',
      markup: false,
      follow: true,
    })
    expect(previewPlan('config.yml', 2048)).toEqual({ view: 'text', markup: false, follow: false })
  })
  it('HTML and SVG are text and never an image', () => {
    expect(previewPlan('logo.svg', 10)).toEqual({ view: 'text', markup: true, follow: false })
  })
  it('a name that says nothing is decided from the bytes', () => {
    expect(previewPlan('data', 10)).toEqual({ view: 'probe' })
  })
  it('a picture and a PDF have a limit, the limit itself still opens; video and sound have none', () => {
    expect(previewPlan('a.png', IMAGE_MAX_BYTES)).toEqual({ view: 'image' })
    expect(previewPlan('a.png', IMAGE_MAX_BYTES + 1)).toEqual({
      view: 'none',
      none: { why: 'too-large', what: 'image', size: IMAGE_MAX_BYTES + 1, limit: IMAGE_MAX_BYTES },
    })
    expect(previewPlan('m.pdf', PDF_MAX_BYTES + 1)).toMatchObject({
      view: 'none',
      none: { why: 'too-large', what: 'pdf' },
    })
    expect(previewPlan('film.mkv', 90 * 1024 ** 3)).toEqual({ view: 'video' })
  })
  it('an archive, a document and a program say which they are', () => {
    expect(previewPlan('a.zip', 1)).toEqual({ view: 'none', none: { why: 'archive' } })
    expect(previewPlan('a.xlsx', 1)).toEqual({ view: 'none', none: { why: 'document' } })
    expect(previewPlan('a.iso', 1)).toEqual({ view: 'none', none: { why: 'program' } })
  })
})

describe('whether the row menu offers Edit', () => {
  it('for a text within the limit', () => {
    expect(canEditByName('a.yml', EDIT_MAX_BYTES)).toBe(true)
    expect(canEditByName('a.html', 1)).toBe(true)
  })
  it('not over the limit, not for an unknown size, not for another kind', () => {
    expect(canEditByName('a.yml', EDIT_MAX_BYTES + 1)).toBe(false)
    expect(canEditByName('a.yml', null)).toBe(false)
    expect(canEditByName('a.jpg', 10)).toBe(false)
    expect(canEditByName('data', 10)).toBe(false)
  })
})

describe('text or not, from the first bytes', () => {
  it('a zero byte is not text; anything else is, an empty file too', () => {
    expect(looksLikeText(bytes('port = 80\n'))).toBe(true)
    expect(looksLikeText(new Uint8Array())).toBe(true)
    expect(looksLikeText(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0]))).toBe(false)
  })
})
