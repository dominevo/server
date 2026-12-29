/** What the encoder of a recording still holds when the pictures jump (planning#1368). */
import { describe, expect, it } from 'vitest'
import { fakeEncoders } from '../../camera-sound/__tests__/fixtures/fake-encoder.js'
import type { RecordedSoundFrame } from '../../media-session/index.js'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { SoundReader } from '../sound-reader.js'

const AT = 1_700_000_000_000
const PACKET_MS = 20

describe('the encoder of a recording when the pictures jump', () => {
  it('gives nothing of the old position any more, before the first packet of the new one', () => {
    const encoders = fakeEncoders()
    const frames: RecordedSoundFrame[] = []
    const reader = new SoundReader(
      {
        ...{ deviceId: 101, logger: specLogger(), spawn: encoders.spawn },
        ffmpegPath: () => 'ffmpeg',
        onFrame: (frame) => frames.push(frame),
        onSilence: () => {},
      },
      true,
    )
    reader.plays(true)
    for (let at = 0; at < 20; at += 1) {
      const sound = { kind: 'opus', channels: 1, durationMs: PACKET_MS } as const
      reader.take({ data: new Uint8Array(40), sound, epochMs: AT + at * PACKET_MS })
    }
    const [encoder] = encoders.made
    encoder?.puts(4)
    const before = frames.length
    expect(before).toBeGreaterThan(0)
    reader.picture(AT - 60_000, true)
    encoder?.puts(4)
    expect(frames).toHaveLength(before)
    reader.close()
    expect(encoders.alive).toHaveLength(0)
  })
})
