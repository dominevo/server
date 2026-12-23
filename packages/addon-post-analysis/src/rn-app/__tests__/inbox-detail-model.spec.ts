import { describe, expect, it } from 'vitest'
import {
  contentText,
  entryExportJson,
  entryMenuActions,
  exportFileName,
  formatBody,
  hasMarkup,
} from '../inbox-detail-model.js'
import type { InboxEntry } from '../inbox-schemas.js'

const ENTRY: InboxEntry = {
  id: 'delivery:a/b',
  ref: 'r1',
  at: 1_700_000_000_000,
  title: 'Person',
  body: '<b>Hello</b> &amp; <i>bye</i><br>line two',
  kind: 'detection',
  deviceId: 4,
  group: { id: 'g1', name: 'Family' },
  ruleName: 'Front door',
  media: [{ kind: 'still', ref: 'artifact:a1' }],
}

describe('formatBody', () => {
  it('reads markup and decodes entities', () => {
    expect(formatBody('<p>a &lt; b</p><p>c</p>')).toBe('a < b\nc')
    expect(formatBody('**bold** and [x](http://h)')).toBe('bold and x (http://h)')
  })
  it('hasMarkup is true only when the formatted view differs', () => {
    expect(hasMarkup('plain text')).toBe(false)
    expect(hasMarkup(ENTRY.body)).toBe(true)
  })
})

describe('contentText', () => {
  it('is the title alone for an empty body, else title and formatted body', () => {
    expect(contentText('T', '')).toBe('T')
    expect(contentText('T', '<b>x</b>')).toBe('T\n\nx')
  })
})

describe('entryExportJson', () => {
  it('exports exactly what the inbox serves, with the source resolved', () => {
    const json = JSON.parse(entryExportJson(ENTRY, 'Garden'))
    expect(json).toMatchObject({
      id: 'delivery:a/b',
      at: new Date(ENTRY.at).toISOString(),
      title: 'Person',
      body: ENTRY.body,
      source: { deviceId: 4, name: 'Garden' },
      group: { id: 'g1', name: 'Family' },
      ruleName: 'Front door',
      media: [{ kind: 'still', ref: 'artifact:a1' }],
    })
  })
  it('the file name is safe', () => {
    expect(exportFileName(ENTRY)).toBe('notification-delivery-a-b.json')
  })
})

describe('entryMenuActions', () => {
  it('offers share and the source toggle only for a body with markup, and never a payload', () => {
    expect(entryMenuActions(ENTRY)).toEqual([
      'raw',
      'share',
      'copyContent',
      'exportJson',
      'copyJson',
    ])
    expect(entryMenuActions({ ...ENTRY, body: 'plain' })).toEqual([
      'share',
      'copyContent',
      'exportJson',
      'copyJson',
    ])
  })
})
