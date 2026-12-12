import type { Readable } from 'node:stream'
import { FrameDecoder, type RelayFrame } from '../shared/terminal-relay-framing.js'

/** Every frame a stream carries until it ends. */
export async function decodeAll(stream: Readable): Promise<RelayFrame[]> {
  const decoder = new FrameDecoder()
  const out: RelayFrame[] = []
  for await (const chunk of stream) out.push(...decoder.push(Buffer.from(chunk)))
  return out
}
