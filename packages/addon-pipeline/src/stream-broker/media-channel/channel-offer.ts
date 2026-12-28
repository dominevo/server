/**
 * The offer of a client, read strictly and written again (planning#1368).
 *
 * Nothing of the client's text reaches the WebRTC stack: what is needed is taken out, checked, and a
 * description of one data channel is built from it. So its addresses and its media sections are gone:
 * the hub sends nothing to an address somebody wrote, it answers where a checked question came from.
 */
import { MEDIA_CHANNEL_OFFER_MAX_CHARS } from '@dominevo/types'

export interface ChannelOffer {
  readonly mid: string
  readonly iceUfrag: string
  readonly icePwd: string
  /** SHA-256 of the client's certificate, upper case with colons. */
  readonly fingerprint: string
  readonly sctpPort: number
}

export type OfferRead =
  | { readonly ok: true; readonly offer: ChannelOffer }
  | { readonly ok: false; readonly detail: string }

const MEDIA_LINE = /^m=application \d{1,5} (?:UDP\/DTLS\/SCTP|TCP\/DTLS\/SCTP) webrtc-datachannel$/

/** The largest message this hub sends fits in what a client takes when it names no size. */
const CLIENT_MESSAGE_MIN_BYTES = 64 * 1024

const refused = (detail: string): OfferRead => ({ ok: false, detail })

export function readChannelOffer(text: string): OfferRead {
  if (text.length > MEDIA_CHANNEL_OFFER_MAX_CHARS) return refused('too long')
  const lines = text.split(/\r?\n/)
  const media = lines.filter((line) => line.startsWith('m='))
  if (media.length !== 1 || !MEDIA_LINE.test(media[0] ?? '')) return refused('not one data channel')

  /** The value of an attribute that must be there once and look like this. */
  const only = (name: string, shape: RegExp): string | null => {
    const values = lines
      .filter((line) => line.startsWith(`a=${name}:`))
      .map((line) => line.slice(name.length + 3))
    const [value] = values
    return values.length === 1 && value !== undefined && shape.test(value) ? value : null
  }
  const mid = only('mid', /^[A-Za-z0-9_-]{1,16}$/)
  const iceUfrag = only('ice-ufrag', /^[A-Za-z0-9+/]{4,256}$/)
  const icePwd = only('ice-pwd', /^[A-Za-z0-9+/]{22,256}$/)
  const fingerprint = only('fingerprint', /^sha-256 (?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/i)
  const port = only('sctp-port', /^\d{1,5}$/)
  if (mid === null || iceUfrag === null || icePwd === null || fingerprint === null) {
    return refused('incomplete')
  }
  const sctpPort = Number(port ?? 0)
  if (sctpPort < 1 || sctpPort > 65_535) return refused('no port of the channel')
  if (only('setup', /^(?:actpass|passive)$/) === null) return refused('it wants to call')
  const size = lines.find((line) => line.startsWith('a=max-message-size:'))?.split(':')[1]
  // 0 is "any size".
  if (size !== undefined && size !== '0' && !(Number(size) >= CLIENT_MESSAGE_MIN_BYTES)) {
    return refused('its messages are too small')
  }
  return {
    ok: true,
    offer: {
      mid,
      iceUfrag,
      icePwd,
      fingerprint: fingerprint.slice('sha-256 '.length).toUpperCase(),
      sctpPort,
    },
  }
}

/** The description the WebRTC stack is given: one data channel, no address, nothing else. */
export function describeChannelOffer(offer: ChannelOffer): string {
  return [
    'v=0',
    'o=- 1 1 IN IP4 0.0.0.0',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${offer.mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=mid:${offer.mid}`,
    `a=ice-ufrag:${offer.iceUfrag}`,
    `a=ice-pwd:${offer.icePwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${offer.fingerprint}`,
    'a=setup:actpass',
    `a=sctp-port:${String(offer.sctpPort)}`,
    'a=max-message-size:65536',
    '',
  ].join('\r\n')
}
