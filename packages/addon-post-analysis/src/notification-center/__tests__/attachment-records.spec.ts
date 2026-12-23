import { describe, expect, it } from 'vitest'
import { attachmentRecords } from '../attachment-records.js'

describe('attachmentRecords', () => {
  it('names each file by its kind, in the order shipped, and keeps the id of a stored one', () => {
    expect(
      attachmentRecords(
        [
          { mediaType: 'image', artifactId: 'a1' },
          { mediaType: 'gif', artifactId: 'a2' },
          { mediaType: 'video', artifactId: 'a3' },
          { mediaType: 'audio', artifactId: 'a4' },
        ],
        'person',
      ),
    ).toEqual([
      { kind: 'still', artifactId: 'a1' },
      { kind: 'gif', artifactId: 'a2' },
      { kind: 'clip', artifactId: 'a3' },
      { kind: 'audio', artifactId: 'a4' },
    ])
  })

  it('keeps a file the hub could not store, with its kind and no id', () => {
    expect(attachmentRecords([{ mediaType: 'video' }], 'person')).toEqual([{ kind: 'clip' }])
  })

  it('tells a face crop from the still', () => {
    expect(
      attachmentRecords([{ mediaType: 'image', artifactId: 'a1', sourceKind: 'faceCrop' }], 'person'),
    ).toEqual([{ kind: 'crop', cropOf: 'face', artifactId: 'a1' }])
  })

  it('calls a subject crop of a person a person crop, and another subject a plain crop', () => {
    expect(
      attachmentRecords([{ mediaType: 'image', artifactId: 'a1', sourceKind: 'crop' }], 'person'),
    ).toEqual([{ kind: 'crop', cropOf: 'person', artifactId: 'a1' }])
    expect(
      attachmentRecords([{ mediaType: 'image', artifactId: 'a1', sourceKind: 'plateCrop' }], 'car'),
    ).toEqual([{ kind: 'crop', artifactId: 'a1' }])
  })

  it('leaves a full-frame still a still', () => {
    expect(
      attachmentRecords([{ mediaType: 'image', artifactId: 'a1', sourceKind: 'keyFrame' }], 'person'),
    ).toEqual([{ kind: 'still', artifactId: 'a1' }])
  })
})
