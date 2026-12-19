import type { BrokerConsumerAttribution } from '@dominevo/types'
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
    })
    expect(out.consumerAttribution.kind).toBe('alexa')
  })

  /** A signalling input with no attribution, typed as the routers declare it. */
  interface SignallingInput {
    readonly consumerAttribution?: BrokerConsumerAttribution
  }
  const unattributed: SignallingInput = {}

  it('never puts the signed-in user on the row; a browser row names only its family', () => {
    const chrome =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
    const out = enrichInputWithClientKind(unattributed, {
      userAgent: chrome,
      deviceCredential: false,
    })
    expect(out.consumerAttribution).toEqual({ kind: 'webrtc-browser', label: 'Chrome' })
    const app = enrichInputWithClientKind(unattributed, {
      userAgent: null,
      deviceCredential: false,
    })
    expect(app.consumerAttribution).toEqual({ kind: 'webrtc-app' })
  })
})
