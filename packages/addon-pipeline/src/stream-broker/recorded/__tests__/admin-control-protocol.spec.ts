/**
 * The admin UI's client-side codec (ui-library) and the broker's schema are two
 * declarations of one wire format. This spec feeds what the admin serializes to
 * the broker's `parseControlMessage`, so they cannot drift apart silently.
 */
import { describe, expect, it } from 'vitest'
import { serializeRecordedCommand } from '../../../../../ui-library/src/lib/recorded-control-protocol'
import { parseControlMessage } from '../control-protocol'

describe('admin control protocol vs broker schema', () => {
  it('a serialized playClip is accepted by the broker, field for field', () => {
    const raw = serializeRecordedCommand({
      t: 'playClip',
      deviceId: 107,
      clipId: 'native:reolink:onboard:592:abc',
      provider: 'provider-reolink',
      offsetMs: 0,
      profile: 'low',
    })
    expect(parseControlMessage(raw)).toEqual({
      t: 'playClip',
      deviceId: 107,
      clipId: 'native:reolink:onboard:592:abc',
      provider: 'provider-reolink',
      offsetMs: 0,
      profile: 'low',
    })
  })

  it('the broker refuses a playClip without offsetMs or with an empty clipId', () => {
    expect(
      parseControlMessage(
        JSON.stringify({ t: 'playClip', deviceId: 1, clipId: 'c', provider: 'p' }),
      ),
    ).toBeNull()
    expect(
      parseControlMessage(
        JSON.stringify({ t: 'playClip', deviceId: 1, clipId: '', provider: 'p', offsetMs: 0 }),
      ),
    ).toBeNull()
  })

  it('seek serializes to what the broker accepts', () => {
    expect(parseControlMessage(serializeRecordedCommand({ t: 'seek', epoch: 5 }))).toEqual({
      t: 'seek',
      epoch: 5,
    })
  })
})
