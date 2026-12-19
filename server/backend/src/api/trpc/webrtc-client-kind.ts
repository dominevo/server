/**
 * Which kind of WebRTC viewer a signalling request comes from, decided from
 * what the request already carries — never from a field the client sends.
 *
 *  - `webrtc-nce`: the notification content extension. It signals with the
 *    phone's device credential (`Principal.deviceBinding`), which no browser
 *    session and no app login holds.
 *  - `webrtc-browser`: a browser User-Agent (`Mozilla/…`).
 *  - `webrtc-app`: everything else that signs in as a person — the native
 *    viewer's HTTP stack (`okhttp`, `CFNetwork`, a Dominevo UA) or no UA at all.
 */
import type { BrokerConsumerAttribution, BrokerConsumerKind } from '@dominevo/types'

export interface WebrtcClientFacts {
  readonly userAgent: string | null
  /** The credential is a phone's device credential. */
  readonly deviceCredential: boolean
  /** Display name of the principal, when there is one. */
  readonly username: string | null
}

export function classifyWebrtcClient(
  facts: Pick<WebrtcClientFacts, 'userAgent' | 'deviceCredential'>,
): BrokerConsumerKind {
  if (facts.deviceCredential) return 'webrtc-nce'
  if (facts.userAgent !== null && facts.userAgent.startsWith('Mozilla/')) return 'webrtc-browser'
  return 'webrtc-app'
}

/**
 * Give a signalling input its attribution when the caller supplied none. A kind
 * a caller set itself (Alexa's addon) is kept: it knows better than a User-Agent.
 */
export function enrichInputWithClientKind<
  TInput extends { consumerAttribution?: BrokerConsumerAttribution },
>(input: TInput, facts: WebrtcClientFacts): TInput {
  if (input.consumerAttribution !== undefined) return input
  return {
    ...input,
    consumerAttribution: {
      kind: classifyWebrtcClient(facts),
      ...(facts.username === null ? {} : { label: facts.username }),
    },
  }
}
