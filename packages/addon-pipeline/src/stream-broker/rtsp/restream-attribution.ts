/**
 * Who an RTSP restream client IS, for the broker's client list.
 *
 * One precedence, decided here and nowhere else:
 *  1. the dial's own declaration (`consumer/<kind>/…` User-Agent, written by the
 *     ONE ffmpeg builder);
 *  2. the purpose the path declared (detection / recording / sentry);
 *  3. one of the system's older User-Agent prefixes (`recorder`, `decode`,
 *     `dominevo-`, `prebuffer`);
 *  4. nothing — `unknown`, which the widget shows with its address.
 *
 * Counting viewers is a different question (`live-viewers.ts`) and reads none of
 * this: attributing a dial must never change whether it is a viewer.
 */
import {
  type BrokerConsumerAttribution,
  type BrokerConsumerKind,
  parseConsumerUserAgent,
} from '@dominevo/types'
import type { RestreamIntent } from './restream-intent.js'

export interface RestreamClientIdentity {
  readonly userAgent: string | null
  readonly remoteAddr: string
  readonly intent: RestreamIntent | null
  readonly muted: boolean
}

const INTENT_KIND: Readonly<Record<RestreamIntent, BrokerConsumerKind>> = {
  detection: 'pipeline',
  recording: 'recording',
  sentry: 'rtsp-listen',
  'live-hls': 'egress',
  relay: 'derived-broker',
  'relay-sound': 'derived-broker',
}

const AGENT_PREFIX_KINDS: readonly (readonly [string, BrokerConsumerKind])[] = [
  ['recorder', 'recording'],
  ['decode', 'pipeline'],
  ['dominevo-', 'derived-broker'],
  ['prebuffer', 'warmup'],
]

export function attributeRestreamClient(client: RestreamClientIdentity): BrokerConsumerAttribution {
  const base = {
    media:
      client.intent === 'relay-sound'
        ? ('audio' as const)
        : client.muted
          ? ('video' as const)
          : ('both' as const),
    remoteAddr: client.remoteAddr,
    ...(client.userAgent === null ? {} : { userAgent: client.userAgent }),
  }
  const declared = parseConsumerUserAgent(client.userAgent)
  if (declared !== null) {
    return {
      ...base,
      kind: declared.kind,
      ...(declared.label === undefined ? {} : { label: declared.label }),
      ...(declared.ownerAddonId === undefined ? {} : { ownerAddonId: declared.ownerAddonId }),
    }
  }
  if (client.intent !== null) return { ...base, kind: INTENT_KIND[client.intent] }
  const ua = client.userAgent
  if (ua !== null) {
    const hit = AGENT_PREFIX_KINDS.find(([prefix]) => ua.startsWith(prefix))
    if (hit !== undefined) return { ...base, kind: hit[1] }
  }
  return { ...base, kind: 'unknown' }
}
