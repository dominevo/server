import { describe, expect, it } from 'vitest'
import { webrtcClientHintsSchema } from '../webrtc-session.cap.js'

describe('webrtcClientHintsSchema', () => {
  it('reads a zero viewport as absent instead of refusing the offer', () => {
    const parsed = webrtcClientHintsSchema.parse({
      viewportWidth: 0,
      viewportHeight: 0,
      devicePixelRatio: 0,
    })
    expect(parsed.viewportWidth).toBeUndefined()
    expect(parsed.viewportHeight).toBeUndefined()
    expect(parsed.devicePixelRatio).toBeUndefined()
  })

  it('keeps a real viewport and accepts hints that are missing', () => {
    expect(
      webrtcClientHintsSchema.parse({ viewportWidth: 1280, viewportHeight: 720 }),
    ).toMatchObject({
      viewportWidth: 1280,
      viewportHeight: 720,
    })
    expect(webrtcClientHintsSchema.parse({})).toEqual({})
  })
})
