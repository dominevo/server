/** The attachment source in an error or log is safe by construction: host + extension only. */
import { describe, expect, it } from 'vitest'
import { describeAttachmentSource } from '../http.js'

const SECRETS = [
  'pass',
  'user',
  'abc123',
  'tok9',
  'aaa.bbb.ccc',
  'frag',
  'qsecret',
  'k%3D1',
  'a~b=',
]

describe('describeAttachmentSource', () => {
  it.each([
    'https://user:pass@hub.example:4443/media/abc123/snap.jpg?x=qsecret#frag',
    'https://hub.example:4443/m/tok9.tok',
    'https://hub.example:4443/m/aaa.bbb.ccc',
    'https://hub.example:4443/m/k%3D1/a~b=.jpg',
  ])('leaks nothing from %s', (url) => {
    const out = describeAttachmentSource(url)
    expect(out.startsWith('hub.example:4443/…/*')).toBe(true)
    for (const s of SECRETS) expect(out).not.toContain(s)
  })

  it('keeps a plain extension', () => {
    expect(describeAttachmentSource('https://hub.example/a/b/snap.jpg')).toBe('hub.example/…/*.jpg')
  })
})
