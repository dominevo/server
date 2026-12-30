import { describe, expect, it } from 'vitest'
import type { ActivityFile, ArtifactCheck, ArtifactChecks } from '../artifact-files.js'
import {
  artifactIdOf,
  galleryLoadOf,
  fileOfGalleryId,
  inboxGalleryItems,
  mediaArtifactIds,
  type InboxGalleryFormat,
} from '../inbox-gallery.js'
import type { InboxEntry } from '../inbox-schemas.js'

const FMT: InboxGalleryFormat = {
  when: (ms) => `t${ms}`,
  size: (b) => `${b}b`,
  source: 'Garden',
  resolve: (path) => ({ url: `https://hub.example${path}` }),
  missingReason: (r) => `reason:${r}`,
}
const FILE: ActivityFile = {
  id: 'a1',
  kind: 'keyframe',
  mediaType: 'image',
  mime: 'image/jpeg',
  sizeBytes: 2048,
  createdAt: 1,
  capturedAt: 500,
  deviceId: 1,
  downloadPath: '/artifacts/a1',
}
const ENTRY: InboxEntry = {
  id: 'e1',
  at: 100,
  title: 'Person',
  body: '',
  kind: 'detection',
  media: [
    { kind: 'still', ref: 'artifact:a1' },
    { kind: 'crop', cropOf: 'person', ref: 'artifact:a2' },
    { kind: 'clip', ref: 'artifact:a3' },
    { kind: 'still', ref: 'artifact:a1' },
    { kind: 'still', ref: 'blob:x' },
  ],
}

describe('inbox gallery items', () => {
  it('reads artifact ids and ignores other references', () => {
    expect(artifactIdOf('artifact:z')).toBe('z')
    expect(artifactIdOf('artifact:')).toBeNull()
    expect(mediaArtifactIds(ENTRY)).toEqual(['a1', 'a2', 'a3'])
  })

  it('shows a found file with its bytes and an unanswered one as checking, never gone', () => {
    const checks: ArtifactChecks = new Map([['a1', { state: 'found', file: FILE }]])
    const items = inboxGalleryItems(ENTRY, checks, FMT)
    expect(items.map((i) => i.id)).toEqual(['a1', 'a2', 'a3'])
    expect(items[0]).toMatchObject({
      kind: 'still',
      url: 'https://hub.example/artifacts/a1',
      size: '2048b',
      time: 't500',
    })
    expect(items[1]).toMatchObject({
      kind: 'crop',
      cropOf: 'person',
      missing: { reason: 'reason:checking' },
    })
    expect(items[2]).toMatchObject({ kind: 'clip', missing: { reason: 'reason:checking' } })
  })

  it('says gone for an absent answer and unverified for a failed one', () => {
    const checks: ArtifactChecks = new Map([
      ['a1', { state: 'absent' }],
      ['a2', { state: 'failed' }],
    ])
    const items = inboxGalleryItems(ENTRY, checks, FMT)
    expect(items[0]).toMatchObject({ missing: { reason: 'reason:gone' } })
    expect(items[1]).toMatchObject({ missing: { reason: 'reason:unverified' } })
    expect(fileOfGalleryId(checks, 'a1')).toBeUndefined()
  })

  it('leaves out a file still being made, and puts one that came late after the others', () => {
    const entry: InboxEntry = {
      ...ENTRY,
      media: [
        { kind: 'still', ref: 'artifact:late' },
        { kind: 'still', ref: 'artifact:a1' },
        { kind: 'gif', ref: 'artifact:g' },
      ],
    }
    const shown = (first: ArtifactChecks): readonly string[] =>
      inboxGalleryItems(entry, first, FMT).map((i) => i.id)
    const quick: [string, ArtifactCheck] = ['a1', { state: 'found', file: FILE }]
    expect(
      shown(
        new Map<string, ArtifactCheck>([
          quick,
          ['late', { state: 'making' }],
          ['g', { state: 'making' }],
        ]),
      ),
    ).toEqual(['a1'])
    const file = { ...FILE, id: 'late' }
    // The gallery opens on the first still: it stays the one the person is looking at.
    expect(
      shown(
        new Map<string, ArtifactCheck>([
          quick,
          ['late', { state: 'found', file, late: true }],
          ['g', { state: 'absent' }],
        ]),
      ),
    ).toEqual(['a1', 'g', 'late'])
  })

  it('waits only when there is nothing to open on', () => {
    const checks: ArtifactChecks = new Map([['a1', { state: 'found', file: FILE }]])
    const stills = inboxGalleryItems(
      { ...ENTRY, media: ENTRY.media?.slice(0, 1) ?? [] },
      checks,
      FMT,
    )
    const clips = inboxGalleryItems(
      { ...ENTRY, media: ENTRY.media?.slice(2, 3) ?? [] },
      checks,
      FMT,
    )
    expect(galleryLoadOf(stills, [])).toBe('ready')
    expect(galleryLoadOf([], [])).toBe('ready')
    expect(galleryLoadOf(stills, [{ kind: 'gif' }])).toBe('ready')
    expect(galleryLoadOf(stills, [{ kind: 'still' }])).toBe('ready')
    expect(galleryLoadOf([], [{ kind: 'gif' }])).toBe('loading')
    expect(galleryLoadOf(clips, [{ kind: 'gif' }])).toBe('ready')
    expect(galleryLoadOf(clips, [{ kind: 'still' }])).toBe('loading')
  })

  it('turns a found animated or video file into the matching kind', () => {
    const entry: InboxEntry = { ...ENTRY, media: [{ kind: 'still', ref: 'artifact:a1' }] }
    const checks: ArtifactChecks = new Map([
      ['a1', { state: 'found', file: { ...FILE, mediaType: 'gif' } }],
    ])
    expect(inboxGalleryItems(entry, checks, FMT)[0]?.kind).toBe('gif')
  })
})
