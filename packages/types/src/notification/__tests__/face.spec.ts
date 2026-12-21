import { describe, expect, it } from 'vitest'
import { CATEGORY_FACE_IDS, PostMessageSchema, faceImagePushRef } from '../face.js'

describe('a posted message click url', () => {
  const accepted = (clickUrl: string) =>
    PostMessageSchema.safeParse({ body: 'x', clickUrl }).success

  it('is https only', () => {
    expect(accepted('https://example.com/door')).toBe(true)
    for (const bad of [
      'javascript:alert(1)',
      'intent://scan#Intent;scheme=zxing;end',
      'file:///etc/passwd',
      'data:text/html,<script>1</script>',
      'http://example.com',
      'myapp://open',
      'not a url',
    ]) {
      expect(accepted(bad)).toBe(false)
    }
  })
})

describe('a face image', () => {
  it('is pushed as an artifact reference, never an asset hash', () => {
    expect(faceImagePushRef({ artifactId: 'art_AAAAAAAAAAAAAAAAAAAAAA' })).toMatch(/^artifact:/)
  })

  it('keeps the category ids the shipped phones file under', () => {
    expect(CATEGORY_FACE_IDS.admin).toBe('5a7b0c1e-0000-4000-8000-000000000001')
    expect(CATEGORY_FACE_IDS.home).toBe('5a7b0c1e-0000-4000-8000-000000000005')
  })
})
