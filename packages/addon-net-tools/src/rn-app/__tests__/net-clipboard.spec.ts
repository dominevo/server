import { describe, expect, it } from 'vitest'
import { addToClip, pasteBar, pasteRequest, type ClipEntry } from '../net-clipboard.js'

const A: Parameters<typeof addToClip>[1] = { hostId: 'a', hostLabel: 'Unraid', shareId: 'sa' }
const entry = (name: string): ClipEntry => ({ path: `docs/${name}`, name })

describe('the file clipboard', () => {
  it('starts with one entry and grows with the same operation on the same share', () => {
    const one = addToClip(null, A, 'copy', entry('a.txt'))
    const two = addToClip(one, A, 'copy', entry('b.txt'))
    expect(two.entries.map((e) => e.name)).toEqual(['a.txt', 'b.txt'])
    expect(addToClip(two, A, 'copy', entry('b.txt')).entries).toHaveLength(2)
  })

  it('starts over when the operation or the share changes', () => {
    const one = addToClip(null, A, 'copy', entry('a.txt'))
    expect(addToClip(one, A, 'move', entry('b.txt')).entries.map((e) => e.name)).toEqual(['b.txt'])
    expect(
      addToClip(one, { ...A, shareId: 'other' }, 'copy', entry('c.txt')).entries.map((e) => e.name),
    ).toEqual(['c.txt'])
  })
})

describe('the paste bar', () => {
  const clip = addToClip(addToClip(null, A, 'copy', entry('a.txt')), A, 'copy', entry('b.txt'))

  it('is hidden with nothing copied', () => {
    expect(pasteBar(null, 'b')).toEqual({ kind: 'hidden' })
  })

  it('is enabled on any OTHER host and names the count and the source host', () => {
    expect(pasteBar(clip, 'b')).toEqual({
      kind: 'ready',
      count: 2,
      hostLabel: 'Unraid',
      operation: 'copy',
    })
  })

  it('is not offered on the host the files came from', () => {
    expect(pasteBar(clip, 'a')).toEqual({ kind: 'hidden' })
  })
})

describe('what Paste here asks the hub', () => {
  it('is a host to host startTransfer into the folder on view, asking on a conflict', () => {
    const clip = addToClip(null, A, 'move', entry('a.txt'))
    expect(pasteRequest(clip, { hostId: 'b', shareId: 'sb', dir: 'in/here' })).toEqual({
      operation: 'move',
      sources: [{ hostId: 'a', shareId: 'sa', path: 'docs/a.txt' }],
      destination: { hostId: 'b', shareId: 'sb', path: 'in/here' },
      conflictPolicy: 'ask',
    })
  })

  it('refuses to build a request onto the source host', () => {
    const clip = addToClip(null, A, 'copy', entry('a.txt'))
    expect(pasteRequest(clip, { hostId: 'a', shareId: 'sa', dir: '' })).toBeNull()
  })
})
