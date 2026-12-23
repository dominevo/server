import { describe, expect, it } from 'vitest'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import {
  activityRow,
  contentText,
  entryExportJson,
  entryMenuActions,
  exportFileName,
  formatBody,
  isNearEnd,
  parseFlag,
  parseViewMode,
  payloadOf,
  repeatsTitle,
  subtitleOf,
  pickPreview,
  shouldLoadPrevious,
} from '../activity-detail-model.js'
import type { ActivityFile, ActivityItem } from '../activity-model.js'

function file(id: string, mediaType: ActivityFile['mediaType'] = 'image'): ActivityFile {
  return {
    id,
    kind: 'event-still',
    mediaType,
    mime: 'image/jpeg',
    sizeBytes: 1,
    createdAt: 1,
    capturedAt: 1,
    deviceId: 7,
    downloadPath: `/p/${id}`,
  }
}

function entryOf(extra: Record<string, unknown>): ActivityItem['entry'] {
  return NcHistoryEntrySchema.parse({
    id: 'd1',
    ruleId: 'r1',
    ruleName: 'Front door',
    delivery: 'immediate',
    targetId: 't1',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: 'rec',
    status: 'sent',
    attempts: 1,
    createdAt: 1,
    updatedAt: 1,
    subject: { className: 'person', zones: [], timestamp: 1 },
    ...extra,
  })
}

function item(over: Partial<ActivityItem> = {}): ActivityItem {
  return {
    id: 'delivery:d1',
    type: 'delivery',
    kind: 'object-event',
    atMs: Date.UTC(2026, 11, 15, 6, 41),
    deviceId: 7,
    title: 'Person at the door',
    body: 'First line\nSecond line',
    ruleId: 'r1',
    ruleName: 'Front door',
    targetId: 't1',
    status: 'sent',
    error: undefined,
    files: [],
    missingFileIds: [],
    filesUnknown: false,
    attached: [],
    filesLoad: 'ready',
    outside: [],
    missingFiles: [],
    entry: undefined,
    export: undefined,
    fileOnly: false,
    ...over,
  }
}

describe('the view and the previews are remembered as strings', () => {
  it('opens on the timeline unless the list was chosen', () => {
    expect(parseViewMode(null)).toBe('timeline')
    expect(parseViewMode('garbage')).toBe('timeline')
    expect(parseViewMode('list')).toBe('list')
  })
  it('reads a flag with its own default', () => {
    expect(parseFlag(null, true)).toBe(true)
    expect(parseFlag('0', true)).toBe(false)
    expect(parseFlag('1', false)).toBe(true)
  })
})

describe('activityRow', () => {
  it('is a bell with no file, a film for an export, the first file kind otherwise', () => {
    expect(activityRow(item()).glyph).toBe('bell')
    expect(activityRow(item({ type: 'export', files: [] })).glyph).toBe('film')
    expect(activityRow(item({ files: [file('a', 'video')] })).glyph).toBe('video')
    expect(activityRow(item({ files: [file('a')] })).glyph).toBe('image')
  })
  it('keeps one line of the body, cut with an ellipsis', () => {
    expect(activityRow(item()).bodyLine).toBe('First line')
    const long = activityRow(item({ body: 'x'.repeat(300) })).bodyLine ?? ''
    expect(long.length).toBeLessThanOrEqual(141)
    expect(long.endsWith('…')).toBe(true)
    expect(activityRow(item({ body: undefined })).bodyLine).toBeUndefined()
  })
})

describe('pickPreview', () => {
  const files = [file('a'), file('b'), file('c')]
  it('shows the selected file, else the first', () => {
    expect(pickPreview(files, 'b')?.id).toBe('b')
    expect(pickPreview(files, 'gone')?.id).toBe('a')
    expect(pickPreview(files, undefined)?.id).toBe('a')
    expect(pickPreview([], 'a')).toBeUndefined()
  })
})

describe('shouldLoadPrevious', () => {
  const base = { endReached: true, pending: false, failed: false, days: 1, maxDays: 14 }
  it('asks for the previous day only at the end, idle and within the bound', () => {
    expect(shouldLoadPrevious(base)).toBe(true)
    expect(shouldLoadPrevious({ ...base, endReached: false })).toBe(false)
    expect(shouldLoadPrevious({ ...base, pending: true })).toBe(false)
    expect(shouldLoadPrevious({ ...base, failed: true })).toBe(false)
    expect(shouldLoadPrevious({ ...base, days: 14 })).toBe(false)
  })
})

describe('formatBody', () => {
  it('turns HTML into text and keeps plain text as it is', () => {
    expect(formatBody('<p>Hello <b>you</b></p><p>Bye&nbsp;now &amp; later</p>')).toBe(
      'Hello you\nBye now & later',
    )
    expect(formatBody('a<br>b')).toBe('a\nb')
    expect(formatBody('plain text')).toBe('plain text')
  })
  it('drops markdown markers', () => {
    expect(formatBody('**bold** and _it_ and `code`')).toBe('bold and it and code')
    expect(formatBody('# Title\n- one\n- two')).toBe('Title\n• one\n• two')
    expect(formatBody('[site](https://x.test)')).toBe('site (https://x.test)')
  })
})

describe('contentText', () => {
  it('is the title and the formatted body', () => {
    expect(contentText('T', '<b>B</b>')).toBe('T\n\nB')
    expect(contentText('T', undefined)).toBe('T')
  })
})

describe('entryExportJson', () => {
  const names = { camera: 'Door', target: 'Phone' }
  it('carries the whole entry, the joined files and the resolved names, pretty-printed', () => {
    const json = entryExportJson(item({ files: [file('a')] }), names)
    expect(json.startsWith('{\n  "')).toBe(true)
    const parsed: unknown = JSON.parse(json)
    expect(parsed).toMatchObject({
      id: 'delivery:d1',
      type: 'delivery',
      kind: 'object-event',
      at: '2026-12-15T06:41:00.000Z',
      status: 'sent',
      rule: { id: 'r1', name: 'Front door' },
      target: { id: 't1', name: 'Phone' },
      camera: { id: 7, name: 'Door' },
      title: 'Person at the door',
      body: 'First line\nSecond line',
      files: [{ id: 'a', downloadPath: '/p/a' }],
    })
  })
  it('names the file after the entry', () => {
    expect(exportFileName(item())).toBe('activity-delivery-d1.json')
  })
})

describe('the header menu is offered for every entry', () => {
  const SEND = ['copyContent', 'shareContent', 'exportJson', 'copyJson']

  it('a delivery, a file and a recording export all get copy, share, export and copy source', () => {
    const recordingExport = item({
      id: 'export:x1',
      type: 'export',
      kind: 'export',
      body: undefined,
      export: {
        id: 'x1',
        deviceId: 7,
        profile: 'mp4',
        fromMs: 1,
        toMs: 2,
        state: 'ready',
        fileBytes: 10,
        createdAt: 1,
        error: null,
      },
    })
    for (const entry of [item(), item({ type: 'file', fileOnly: true }), recordingExport]) {
      expect(entryMenuActions(entry)).toEqual(expect.arrayContaining(SEND))
    }
  })

  it('offers the payload only where an entry has one, and the source only for a markup body', () => {
    expect(entryMenuActions(item({ body: undefined }))).toEqual(SEND)
    const withPayload = item({
      entry: entryOf({
        subject: {
          className: 'x',
          zones: [],
          timestamp: 1,
          systemEvent: {
            kind: 'addon-event',
            subject: 's',
            title: 't',
            body: 'b',
            data: { k: 1 },
          },
        },
      }),
    })
    expect(entryMenuActions(withPayload)).toContain('payload')
    expect(entryMenuActions(item({ body: '<b>hi</b>' }))).toContain('raw')
  })

  it('the sheet and the pane draw the menu without a kind gate', async () => {
    const { readFileSync } = await import('node:fs')
    for (const name of ['ActivityEntrySheet.tsx', 'ActivityDetailBody.tsx']) {
      const source = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
      expect(source).not.toMatch(/export\w*\s*===\s*undefined\s*\?\s*\(?\s*<ActivityEntryMenu/)
      expect(source).toContain('<ActivityEntryMenu')
    }
  })
})

describe('payloadOf', () => {
  it('is the system event data when the row has it, else nothing', () => {
    expect(payloadOf(item())).toBeUndefined()
  })
})

describe('isNearEnd', () => {
  const at = (offsetY: number) =>
    isNearEnd({ offsetY, viewHeight: 600, contentHeight: 2000, threshold: 200 })
  it('fires inside the threshold of the end, not before, and never on empty content', () => {
    expect(at(1100)).toBe(false)
    expect(at(1200)).toBe(true)
    expect(isNearEnd({ offsetY: 0, viewHeight: 600, contentHeight: 0, threshold: 200 })).toBe(false)
  })
})

describe('a line that repeats the title', () => {
  it('is not shown under it, whatever its case or spacing', () => {
    expect(repeatsTitle('  Person at the Door ', 'person at the door')).toBe(true)
    expect(repeatsTitle('Person near the door', 'person at the door')).toBe(false)
    expect(repeatsTitle(undefined, 'x')).toBe(false)
  })
  it('hides the body line and the subtitle when they say the title again', () => {
    expect(
      activityRow(item({ body: 'Person at the door\nmore' }), 'person at the door').bodyLine,
    ).toBeUndefined()
    expect(activityRow(item({ body: 'Seen at 06:41' }), 'Person at the door').bodyLine).toBe(
      'Seen at 06:41',
    )
    const withLabel = item({
      entry: entryOf({
        subject: { label: 'Person at the door', className: 'person', zones: [], timestamp: 1 },
      }),
    })
    expect(subtitleOf(withLabel, 'person at the door ')).toBeUndefined()
    expect(subtitleOf(withLabel, 'Visitor')).toBe('Person at the door')
  })
})

describe('the rule line above the title', () => {
  it('is dropped when the rule name is the title, kept when it says something else', () => {
    expect(
      activityRow(item({ ruleName: 'Person at the door' }), ' person at the DOOR').ruleName,
    ).toBeUndefined()
    expect(activityRow(item({ ruleName: 'Front door' }), 'Person at the door').ruleName).toBe(
      'Front door',
    )
  })
})

describe('the JSON export keeps no person', () => {
  it('drops the sender and each member id of a group post, keeping their outcomes', () => {
    const post = {
      groupId: 'g',
      groupName: 'Family',
      priority: 1,
      senderUserId: 'u-sender',
      members: [
        { targetId: 'u-1', status: 'sent' },
        { targetId: 'u-2', status: 'dead', reason: 'no token' },
      ],
    }
    const json = entryExportJson(item({ entry: entryOf({ groupPost: post }) }), {
      camera: 'c',
      target: undefined,
    })
    expect(json).not.toContain('u-sender')
    expect(json).not.toContain('u-1')
    expect(json).not.toContain('u-2')
    expect(JSON.parse(json)).toMatchObject({
      entry: {
        groupPost: { members: [{ status: 'sent' }, { status: 'dead', reason: 'no token' }] },
      },
    })
  })
})
