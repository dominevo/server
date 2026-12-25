import { describe, expect, it } from 'vitest'
import { attachmentsOf, chosenAttachment, stageOf } from '../inbox-attachments.js'
import type { InboxEntry, InboxMedia } from '../inbox-schemas.js'

const entry = (media: readonly InboxMedia[], thumbnail?: string): InboxEntry => ({
  id: 'e',
  at: 1,
  title: 't',
  body: '',
  kind: 'k',
  media: [...media],
  ...(thumbnail === undefined ? {} : { thumbnail }),
})
const m = (kind: InboxMedia['kind'], id: string, cropOf?: 'person' | 'face'): InboxMedia => ({
  kind,
  ref: `artifact:${id}`,
  ...(cropOf === undefined ? {} : { cropOf }),
})
const names = (e: InboxEntry): unknown[] => attachmentsOf(e).map((a) => [a.id, a.labelKey, a.nth])

describe('the attachments of a notification', () => {
  it('names each kind once, in the order they came', () => {
    expect(names(entry([m('still', 'a'), m('gif', 'b'), m('clip', 'c'), m('audio', 'd')]))).toEqual(
      [
        ['a', 'app.inbox.media.still', null],
        ['b', 'app.inbox.media.gif', null],
        ['c', 'app.inbox.media.clip', null],
        ['d', 'app.inbox.media.audio', null],
      ],
    )
  })
  it('numbers two of one name, and only those', () => {
    expect(names(entry([m('still', 'a'), m('clip', 'c'), m('still', 'b')]))).toEqual([
      ['a', 'app.inbox.media.still', 1],
      ['c', 'app.inbox.media.clip', null],
      ['b', 'app.inbox.media.still', 2],
    ])
  })
  it('tells a face from a person: different names, no number', () => {
    expect(
      names(entry([m('crop', 'a', 'person'), m('crop', 'b', 'face'), m('crop', 'c')])),
    ).toEqual([
      ['a', 'app.inbox.media.person', null],
      ['b', 'app.inbox.media.face', null],
      ['c', 'app.inbox.media.crop', null],
    ])
  })
  it('counts one file named twice once, and skips a reference it cannot read', () => {
    const e = entry([m('still', 'a'), m('still', 'a'), { kind: 'still', ref: 'https://x/y' }])
    expect(names(e)).toEqual([['a', 'app.inbox.media.still', null]])
  })
  it('shows the thumbnail of an entry that lists no files', () => {
    expect(names(entry([], 'artifact:t'))).toEqual([['t', 'app.inbox.media.still', null]])
    expect(names(entry([]))).toEqual([])
  })
})

describe('the attachment shown', () => {
  const list = attachmentsOf(entry([m('clip', 'c'), m('still', 'a'), m('audio', 'd')]))
  it('opens on the first photo, else on the first file', () => {
    expect(chosenAttachment(list, undefined)?.id).toBe('a')
    expect(
      chosenAttachment(attachmentsOf(entry([m('audio', 'd'), m('clip', 'c')])), undefined)?.id,
    ).toBe('d')
    expect(chosenAttachment([], undefined)).toBeNull()
  })
  it('keeps the one the person picked while it exists', () => {
    expect(chosenAttachment(list, 'd')?.id).toBe('d')
    expect(chosenAttachment(list, 'gone')?.id).toBe('a')
  })
  it('has one size for all of them, so that changing never moves the list', () => {
    expect(stageOf(list)).toBe('picture')
    expect(stageOf(attachmentsOf(entry([m('audio', 'd')])))).toBe('sound')
  })
})
