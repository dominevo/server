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
 *    A missing or unrecognised agent is deliberately NOT `unknown`: `unknown`
 *    is not a viewer kind (`live-viewers.ts`), so a native viewer that sends no
 *    User-Agent would silently stop counting as someone watching.
 *
 * The row's label never carries who is watching: the list is served at the
 * `protected` tier, so a login name there would tell every signed-in user who
 * else is on a camera. A browser row is labelled with the browser family only.
 */
import type { BrokerConsumerAttribution, BrokerConsumerKind } from '@dominevo/types'

export interface WebrtcClientFacts {
  readonly userAgent: string | null
  /** The credential is a phone's device credential. */
  readonly deviceCredential: boolean
}

export function classifyWebrtcClient(
  facts: Pick<WebrtcClientFacts, 'userAgent' | 'deviceCredential'>,
): BrokerConsumerKind {
  if (facts.deviceCredential) return 'webrtc-nce'
  if (facts.userAgent !== null && facts.userAgent.startsWith('Mozilla/')) return 'webrtc-browser'
  return 'webrtc-app'
}

const BROWSER_FAMILIES: readonly (readonly [string, string])[] = [
  ['Edg/', 'Edge'],
  ['OPR/', 'Opera'],
  ['Firefox/', 'Firefox'],
  ['Chrome/', 'Chrome'],
  ['Safari/', 'Safari'],
]

/** The browser family a `Mozilla/` agent names — never anything about the person. */
export function browserFamily(userAgent: string | null): string | undefined {
  if (userAgent === null) return undefined
  return BROWSER_FAMILIES.find(([token]) => userAgent.includes(token))?.[1]
}

/**
 * Give a signalling input its attribution when the caller supplied none. A kind
 * a caller set itself (Alexa's addon) is kept: it knows better than a User-Agent.
 */
export function enrichInputWithClientKind<
  TInput extends { consumerAttribution?: BrokerConsumerAttribution },
>(input: TInput, facts: WebrtcClientFacts): TInput {
  if (input.consumerAttribution !== undefined) return input
  const kind = classifyWebrtcClient(facts)
  const label = kind === 'webrtc-browser' ? browserFamily(facts.userAgent) : undefined
  return {
    ...input,
    consumerAttribution: { kind, ...(label === undefined ? {} : { label }) },
  }
}
