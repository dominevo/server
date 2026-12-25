import { describe, expect, it } from 'vitest'
import { attachmentRecords } from '../attachment-records.js'

describe('attachmentRecords', () => {
  it('names each file by its kind, in the order shipped, and keeps the id of a stored one', () => {
    expect(
      attachmentRecords([
        { mediaType: 'image', artifactId: 'a1' },
        { mediaType: 'gif', artifactId: 'a2' },
        { mediaType: 'video', artifactId: 'a3' },
        { mediaType: 'audio', artifactId: 'a4' },
      ]),
    ).toEqual([
      { kind: 'still', artifactId: 'a1' },
      { kind: 'gif', artifactId: 'a2' },
      { kind: 'clip', artifactId: 'a3' },
      { kind: 'audio', artifactId: 'a4' },
    ])
  })

  it('keeps a file the hub could not store, with its kind and no id', () => {
    expect(attachmentRecords([{ mediaType: 'video' }])).toEqual([{ kind: 'clip' }])
  })
})
