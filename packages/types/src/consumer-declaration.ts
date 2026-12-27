/**
 * The consumer DECLARATION: who holds a camera's source, said once at the
 * attach point.
 *
 * A consumer that attaches through an object (a WebRTC session, a watch
 * session, the talk lease) carries a `BrokerConsumerAttribution` itself. One
 * that attaches by DIALLING the broker's RTSP restream has only the dial, and an
 * ffmpeg that says nothing is `Lavf/<version>` on the client list. The dial
 * therefore declares itself in its `User-Agent`, written by the ONE ffmpeg
 * builder (`FfmpegInputPlan.consumer`) and read by the restream server
 * (`parseConsumerUserAgent`). Writer and reader live in this one module so they
 * cannot drift apart.
 *
 * The prefix is deliberately NOT one of the broker's internal prefixes
 * (`live-viewers.ts`): declaring who you are must not change whether you count
 * as a viewer.
 */

/** Every kind of consumer the broker's client list can name. */
export const BROKER_CONSUMER_KINDS = [
  'alexa',
  'homekit',
  'homekit-hksv',
  'onvif',
  'webrtc-nce',
  'webrtc-app',
  'webrtc-browser',
  'webrtc-whep',
  'ws-live',
  'jpeg-watch',
  'talk',
  'rtsp-listen',
  'egress',
  'derived-broker',
  'grid',
  'recording',
  'pipeline',
  'snapshot',
  'warmup',
  'unknown',
] as const

export type ConsumerKindName = (typeof BROKER_CONSUMER_KINDS)[number]

/** What a dialling consumer says about itself. */
export interface ConsumerDeclaration {
  readonly kind: ConsumerKindName
  /** Free text that tells two consumers of one kind apart (`camera 101`, a user). */
  readonly label?: string
  readonly ownerAddonId?: string
}

export const CONSUMER_USER_AGENT_PREFIX = 'consumer/'

function isConsumerKind(value: string): value is ConsumerKindName {
  return BROKER_CONSUMER_KINDS.some((k) => k === value)
}

/** `consumer/<kind>/<owner>/<label>`, each part URI-encoded so a `/` in a label survives. */
export function formatConsumerUserAgent(declaration: ConsumerDeclaration): string {
  const owner = encodeURIComponent(declaration.ownerAddonId ?? '')
  const label = encodeURIComponent(declaration.label ?? '')
  return `${CONSUMER_USER_AGENT_PREFIX}${declaration.kind}/${owner}/${label}`
}

/** The declaration a `User-Agent` carries, or `null` when it carries none. */
export function parseConsumerUserAgent(userAgent: string | null): ConsumerDeclaration | null {
  if (userAgent === null || !userAgent.startsWith(CONSUMER_USER_AGENT_PREFIX)) return null
  const parts = userAgent.slice(CONSUMER_USER_AGENT_PREFIX.length).split('/')
  const kind = parts[0] ?? ''
  if (!isConsumerKind(kind)) return null
  const decode = (raw: string | undefined): string | undefined => {
    if (raw === undefined || raw === '') return undefined
    try {
      return decodeURIComponent(raw)
    } catch {
      return undefined
    }
  }
  const ownerAddonId = decode(parts[1])
  const label = decode(parts[2])
  return {
    kind,
    ...(label === undefined ? {} : { label }),
    ...(ownerAddonId === undefined ? {} : { ownerAddonId }),
  }
}
