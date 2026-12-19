import { describe, expect, it } from 'vitest'
import { classifyWebrtcClient, enrichInputWithClientKind } from '../webrtc-client-kind.js'

describe('webrtc client kind', () => {
  it('a phone credential is nce, a browser agent is browser, anything else is app', () => {
    expect(classifyWebrtcClient({ userAgent: 'Mozilla/5.0', deviceCredential: true })).toBe(
      'webrtc-nce',
    )
    expect(classifyWebrtcClient({ userAgent: 'Mozilla/5.0', deviceCredential: false })).toBe(
      'webrtc-browser',
    )
    expect(classifyWebrtcClient({ userAgent: 'okhttp/4', deviceCredential: false })).toBe(
      'webrtc-app',
    )
    expect(classifyWebrtcClient({ userAgent: null, deviceCredential: false })).toBe('webrtc-app')
  })

  it('keeps an attribution the caller already supplied', () => {
    const input = { consumerAttribution: { kind: 'alexa' as const } }
    const out = enrichInputWithClientKind(input, {
      userAgent: 'Mozilla/5.0',
      deviceCredential: false,
      username: 'bob',
    })
    expect(out.consumerAttribution.kind).toBe('alexa')
  })

  it('names the user as the label when it declares one', () => {
    const out = enrichInputWithClientKind(
      {},
      { userAgent: 'Mozilla/5.0', deviceCredential: false, username: 'bob' },
    )
    expect(out.consumerAttribution).toMatchObject({ kind: 'webrtc-browser', label: 'bob' })
  })
})
