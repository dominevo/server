import { describe, expect, it } from 'vitest'
import { previewPlan, type NoPreview } from '../file-kind.js'
import { EN } from '../i18n/index.js'
import {
  canEditFile,
  canEditText,
  coversArea,
  followRule,
  heldPart,
  isMediaOpen,
  noPreviewWords,
  savedAs,
  textNote,
  viewOf,
  type OpenFile,
  type OpenState,
} from '../open-file.js'
import type { ReadyText } from '../text-reader.js'

const KB = 1024
const MB = 1024 * KB
const file = (over: Partial<OpenFile> = {}): OpenFile => ({
  address: { hostId: 'h', shareId: 's', path: `etc/${over.name ?? 'app.conf'}` },
  name: 'app.conf',
  size: 2 * KB,
  modifiedAt: 1,
  permissions: null,
  hostLabel: 'NAS',
  shareLabel: 'Docs',
  readOnly: false,
  ...over,
})
const state = (f: OpenFile, over: Partial<OpenState> = {}): OpenState => ({
  file: f,
  view: viewOf(f),
  editing: null,
  ...over,
})
const text = (over: Partial<ReadyText> = {}): ReadyText => ({
  phase: 'ready',
  run: 1,
  lines: [],
  window: { from: 0, to: 0, size: 0, chunks: [], waiting: new Uint8Array() },
  utf8: true,
  loadingEarlier: false,
  restarted: false,
  stalled: false,
  ...over,
})

describe('what an opened file covers', () => {
  it('a text, a PDF and a file with no preview take the place of the list', () => {
    for (const name of ['app.conf', 'a.pdf', 'a.zip', 'nothing'])
      expect(coversArea(state(file({ name })))).toBe(true)
  })
  it('a picture, a video and a sound stand over the list', () => {
    for (const name of ['a.jpg', 'a.mp4', 'a.mp3']) {
      expect(isMediaOpen(state(file({ name })))).toBe(true)
      expect(coversArea(state(file({ name })))).toBe(false)
    }
  })
  it('a picture that cannot be drawn becomes a page that says why', () => {
    const failed = state(file({ name: 'a.jpg' }), {
      view: { view: 'none', none: { why: 'format' } },
    })
    expect(coversArea(failed)).toBe(true)
  })
  it('nothing open covers nothing', () => {
    expect(coversArea(null)).toBe(false)
    expect(isMediaOpen(null)).toBe(false)
  })
})

describe('a size the listing did not give', () => {
  it('is asked for only where a limit depends on it, never taken for zero', () => {
    expect(viewOf(file({ name: 'a.pdf', size: null }))).toEqual({ view: 'asking' })
    expect(viewOf(file({ name: 'a.jpg', size: null }))).toEqual({ view: 'asking' })
    expect(viewOf(file({ name: 'a.txt', size: null })).view).toBe('text')
    expect(viewOf(file({ name: 'a.mp4', size: null })).view).toBe('video')
  })
  it('gives no Edit', () => {
    expect(canEditFile(file({ size: null }))).toBe(false)
  })
})

describe('Edit', () => {
  it('needs a text within the limit on a share that can be written', () => {
    expect(canEditFile(file())).toBe(true)
    expect(canEditFile(file({ readOnly: true }))).toBe(false)
    expect(canEditFile(file({ size: 257 * KB }))).toBe(false)
    expect(canEditFile(file({ name: 'a.jpg' }))).toBe(false)
  })
  it('on an open text, needs every byte to be UTF-8 and known', () => {
    const f = file({ name: 'nothing' })
    expect(canEditText(f, text())).toBe(true)
    expect(canEditText(f, text({ utf8: false }))).toBe(false)
    expect(canEditText(f, text({ utf8: null }))).toBe(false)
    expect(canEditText({ ...f, readOnly: true }, text())).toBe(false)
  })
  it('after a save as a copy, the copy is the open file', () => {
    const next = savedAs(file(), {
      kind: 'saved',
      path: 'etc/app (copy).conf',
      name: 'app (copy).conf',
      sha256: 'x',
      size: 9,
      modifiedAt: null,
      lostAccess: null,
      leftover: null,
    })
    expect(next).toMatchObject({
      name: 'app (copy).conf',
      size: 9,
      modifiedAt: null,
      address: { hostId: 'h', shareId: 's', path: 'etc/app (copy).conf' },
    })
  })
})

describe('Follow', () => {
  it('starts on for a log, is offered for a long text, and not for a small one', () => {
    expect(followRule(previewPlan('a.log', 10), 10)).toEqual({ offered: true, on: true })
    expect(followRule(previewPlan('a.txt', 10), 10)).toEqual({ offered: false, on: false })
    expect(followRule(previewPlan('syslog', 9 * MB), 9 * MB)).toEqual({ offered: true, on: false })
  })
})

describe('the lines above a text', () => {
  const window = (from: number, held: number, size: number) => ({
    from,
    to: size,
    size,
    chunks: [new Uint8Array(held)],
    waiting: new Uint8Array(),
  })
  it('name the part only when the file starts before it', () => {
    expect(heldPart(window(0, 10, 10))).toBeNull()
    // The first line, cut by the read, is dropped: still "1 MB" for the person.
    expect(heldPart(window(47 * MB + 90, MB - 90, 48 * MB))).toEqual({
      megabytes: 1,
      size: 48 * MB,
      full: false,
    })
    expect(heldPart(window(43 * MB, 5 * MB, 48 * MB))).toMatchObject({ megabytes: 5, full: true })
  })
  it('say why there is no Edit, and what happened to the file', () => {
    expect(textNote(file(), text(), false)).toBeNull()
    expect(textNote(file({ readOnly: true }), text(), false)).toEqual({
      icon: 'lock',
      keys: ['net.text.note.readOnly'],
    })
    expect(textNote(file(), text(), true)?.keys).toEqual(['net.text.note.markup'])
    expect(textNote(file(), text({ utf8: false }), false)?.keys).toEqual(['net.text.note.notUtf8'])
    expect(textNote(file({ readOnly: true }), text({ stalled: true }), false)).toEqual({
      icon: 'info',
      keys: ['net.text.note.stalled', 'net.text.note.readOnly'],
    })
  })
})

describe('a file with nothing to show', () => {
  it('has a title, a body and a glyph for every reason, in the words of the catalog', () => {
    const reasons: readonly NoPreview[] = [
      { why: 'archive' },
      { why: 'document' },
      { why: 'program' },
      { why: 'binary' },
      { why: 'format' },
      { why: 'no-parts' },
      { why: 'too-large', what: 'pdf', size: 2, limit: 1 },
      { why: 'too-large', what: 'image', size: 2, limit: 1 },
    ]
    const words = reasons.map(noPreviewWords)
    for (const { titleKey, bodyKey } of words) {
      expect(EN.strings[titleKey]).toBeDefined()
      expect(EN.strings[bodyKey]).toBeDefined()
    }
    expect(new Set(words.map((w) => w.bodyKey)).size).toBe(reasons.length)
    expect(words[6]?.icon).toBe('file-text')
  })
})
