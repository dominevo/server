import type { MediaAccept } from '@dominevo/types'
import { resolveClientOfferTranscodeToBaseline } from '../webrtc/broker-webrtc-server.js'
import type { SourceCodec } from './source-codec.js'

/** What is done with a stream for a device: the table of the live view (D1293). */
export type CodecChoice =
  | { readonly kind: 'as-is' }
  /** The device was never asked about this string, and the answer decides. */
  | { readonly kind: 'ask'; readonly codec: string }
  /** It takes the profile at a lower level only: a lower stream of the camera first. */
  | { readonly kind: 'lower-stream' }
  | { readonly kind: 'convert' }

const H264 = 'avc1.'
const H265 = 'hvc1.'

const includes = (list: readonly string[], codec: string): boolean =>
  list.some((said) => said.toLowerCase() === codec.toLowerCase())

/** Whether the device said no to this one. */
export const refusedByDevice = (codec: string, accept: MediaAccept): boolean =>
  includes(accept.no, codec)

/**
 * The same table as the WebRTC view, decided from the device's answers for exact codec strings instead
 * of from an offer. What is not known yet is served as it is, there as here.
 */
export function chooseCodec(source: SourceCodec | null, accept: MediaAccept): CodecChoice {
  if (source === null) return { kind: 'as-is' }
  const { codec, string } = source
  if (string === null) {
    const takes = codec === 'h264' || accept.yes.some((said) => said.startsWith(H265))
    return { kind: takes ? 'as-is' : 'convert' }
  }
  if (refusedByDevice(string, accept)) {
    if (codec === 'h265') return { kind: 'convert' }
    const taken = accept.yes
      .filter((said) => said.startsWith(H264))
      .map((said) => said.slice(H264.length))
    const profileRefused = resolveClientOfferTranscodeToBaseline(
      'H264',
      string.slice(H264.length),
      taken,
    )
    return { kind: profileRefused ? 'convert' : 'lower-stream' }
  }
  return includes(accept.yes, string) ? { kind: 'as-is' } : { kind: 'ask', codec: string }
}
