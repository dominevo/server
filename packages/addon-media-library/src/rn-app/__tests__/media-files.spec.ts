import { describe, expect, it } from 'vitest'
import { MEDIA_FILE_REFUSALS, MediaBinPreviewSchema, MediaTitleFilesSchema } from '@dominevo/types'
import { EN, IT, translatorFor } from '../i18n/index.js'
import {
  daysLeftText,
  errorKey,
  readErrorKey,
  followView,
  formatBytes,
  formatOf,
  keepChoices,
  lesserCopies,
  refusalKey,
} from '../media-files.js'
import { parseBinPreview, parseTitleFiles } from '../media-files-parse.js'
import { filesPath, parseMediaPath, seasonFilesPath } from '../media-routes.js'
import { E2, E3, E3_COPY, TITLE, preview } from './media-files-fixture.js'

const t = translatorFor('en')

describe('the words of a refusal', () => {
  it('has one sentence of its own for every reason, in both languages', () => {
    for (const catalog of [EN, IT]) {
      const sentences = MEDIA_FILE_REFUSALS.map((reason) => catalog.strings[refusalKey(reason)])
      expect(sentences.every((sentence) => typeof sentence === 'string')).toBe(true)
      expect(new Set(sentences).size).toBe(MEDIA_FILE_REFUSALS.length)
    }
  })
  it('tells the hub’s refusals apart, and says unknown for no answer', () => {
    expect(errorKey(new Error('forbidden: only an administrator'))).toBe(
      'media.files.error.forbidden',
    )
    expect(errorKey(new Error('unknown-entry: b1'))).toBe('media.files.error.unknown-entry')
    expect(errorKey(new Error('socket closed'))).toBe('media.files.error.unknown')
    // a failed read changed nothing, so its sentence never doubts an operation
    expect(readErrorKey(new Error('socket closed'))).toBe('media.files.error.read')
    expect(readErrorKey(new Error('forbidden: no'))).toBe('media.files.error.forbidden')
  })
})

describe('how a file reads', () => {
  it('lists what the scan read, and nothing for a file it did not', () => {
    expect(formatOf(E2)).toBe('1080p · H.264 · MKV')
    expect(formatOf({ quality: null, codec: null, container: null })).toBeNull()
  })
  it('calls a copy every file of an episode but the best one', () => {
    expect([...lesserCopies([E3_COPY, E2, E3])]).toEqual([E3_COPY.id])
  })
  it('formats sizes in the language', () => {
    expect(formatBytes(1_800_000_000, 'it')).toBe('1,8 GB')
    expect(formatBytes(1_100_000_000_000, 'en')).toBe('1.1 TB')
  })
})

describe('a followed title in the confirmation', () => {
  it('offers the switch only when the hub says it can be done', () => {
    const possible = followView(preview({ stopFetching: 'possible' }), true, t)
    expect(possible.toggle).toContain('S2 E2')
    expect(possible.stays).toEqual([])
    const off = followView(preview({ stopFetching: 'possible' }), false, t)
    expect(off.stays.join(' ')).toContain('stays followed')
  })
  it('otherwise says it stays followed and what may come back', () => {
    const view = followView(preview(), true, t)
    expect(view.toggle).toBeNull()
    expect(view.stays).toEqual([
      'The series stays followed.',
      'These may be downloaded again: S2 E2',
    ])
  })
  it('says nothing of a title nobody follows', () => {
    expect(followView(preview({ followed: false }), true, t)).toEqual({ toggle: null, stays: [] })
  })
})

describe('the bin', () => {
  it('never counts an unreadable date as days', () => {
    expect(daysLeftText(null, t)).toBe(t('media.files.bin.undated'))
    expect(daysLeftText(0, t)).toBe(t('media.files.bin.today'))
    expect(daysLeftText(2, t)).toBe('2 days left')
  })
  it('keeps the hub’s own number of days among the choices', () => {
    expect(keepChoices(45)).toContain(45)
  })
})

describe('the paths', () => {
  it('parse back into their routes', () => {
    expect(parseMediaPath(filesPath('a:s:1'))).toEqual({ name: 'Files', params: { id: 'a:s:1' } })
    expect(parseMediaPath(seasonFilesPath('x', 2))).toEqual({
      name: 'SeasonFiles',
      params: { id: 'x', season: 2 },
    })
    expect(parseMediaPath('/bin')).toEqual({ name: 'Bin', params: {} })
  })
})

describe('reading the answers without a schema library', () => {
  it('reads what the contract describes, as the contract does', () => {
    expect(parseTitleFiles(TITLE)).toEqual(MediaTitleFilesSchema.parse(TITLE))
    expect(parseBinPreview(preview())).toEqual(MediaBinPreviewSchema.parse(preview()))
  })
  it('refuses a shape it cannot read, and never takes it for an empty one', () => {
    expect(() => parseTitleFiles(null)).toThrow('unreadable answer')
    expect(() => parseTitleFiles({ ...TITLE, seasons: undefined })).toThrow('unreadable answer')
    expect(() => parseBinPreview(preview({ totalBytes: -1 }))).toThrow('unreadable answer')
    expect(() => parseTitleFiles({ ...TITLE, kind: 'other' })).toThrow('unreadable answer')
  })
})
