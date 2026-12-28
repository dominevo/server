/**
 * The offer is read strictly and written again (planning#1368): what a client writes beside the few
 * values that are needed never reaches the WebRTC stack.
 *
 * Disarm: `describeChannelOffer` answers the client's text -> "keeps nothing else".
 */
import { MEDIA_CHANNEL_OFFER_MAX_CHARS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { describeChannelOffer, readChannelOffer } from '../channel-offer.js'

const FINGERPRINT = Array.from({ length: 32 }, () => 'AB').join(':')
const OFFER = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:1 1 udp 2122260223 192.0.2.7 50000 typ host',
  'a=end-of-candidates',
  'a=ice-ufrag:abcd',
  'a=ice-pwd:aaaaaaaaaaaaaaaaaaaaaaaa',
  'a=ice-options:trickle',
  `a=fingerprint:sha-256 ${FINGERPRINT}`,
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n')
const without = (start: string): string =>
  OFFER.split('\r\n')
    .filter((line) => !line.startsWith(start))
    .join('\r\n')

describe('reading an offer', () => {
  it('takes what a browser offers', () => {
    expect(readChannelOffer(OFFER)).toEqual({
      ok: true,
      offer: {
        mid: '0',
        iceUfrag: 'abcd',
        icePwd: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        fingerprint: FINGERPRINT,
        sctpPort: 5000,
      },
    })
  })

  it.each([
    ['too long', OFFER + 'a'.repeat(MEDIA_CHANNEL_OFFER_MAX_CHARS)],
    ['nothing', ''],
    ['no channel', without('m=')],
    ['a video section too', `${OFFER}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n`],
    ['two channels', `${OFFER}m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n`],
    ['no password', without('a=ice-pwd')],
    ['two passwords', `${OFFER}a=ice-pwd:bbbbbbbbbbbbbbbbbbbbbbbb\r\n`],
    ['a password with other signs', OFFER.replace('a=ice-pwd:aaa', 'a=ice-pwd:a a')],
    ['no fingerprint', without('a=fingerprint')],
    ['a weak fingerprint', OFFER.replace('sha-256', 'sha-1')],
    ['it calls the hub', OFFER.replace('a=setup:actpass', 'a=setup:active')],
    ['no port', without('a=sctp-port')],
    ['a port that is none', OFFER.replace('a=sctp-port:5000', 'a=sctp-port:70000')],
    ['messages that are too small', OFFER.replace(':262144', ':1000')],
    ['a size that is no number', OFFER.replace(':262144', ':many')],
  ])('refuses %s', (_what, text) => {
    expect(readChannelOffer(text).ok).toBe(false)
  })
})

describe('what the stack is given', () => {
  it('keeps nothing else: no address, no end of them, no line of the client', () => {
    const read = readChannelOffer(`${OFFER}a=x-anything:here\r\n`)
    if (!read.ok) throw new Error(read.detail)
    const text = describeChannelOffer(read.offer)
    expect(text).not.toMatch(/candidate|192\.0\.2\.7|x-anything|127\.0\.0\.1/)
    expect(readChannelOffer(text)).toEqual(read)
  })
})
