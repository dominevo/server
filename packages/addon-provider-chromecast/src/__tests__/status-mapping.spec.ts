import { describe, expect, it } from 'vitest'
import { DEFAULT_MEDIA_RECEIVER_APP_ID, type CastReceiverSnapshot } from '../cast/messages.js'
import { mapSnapshot } from '../devices/status-mapping.js'

const NOW = 1_800_000_000_000

function snap(over: Partial<CastReceiverSnapshot>): CastReceiverSnapshot {
  return {
    appId: DEFAULT_MEDIA_RECEIVER_APP_ID,
    sessionId: 's1',
    playerState: null,
    idleReason: null,
    currentTimeMs: null,
    positionReportedAtMs: null,
    mediaPending: false,
    durationMs: null,
    contentId: null,
    volume: null,
    muted: null,
    ...over,
  }
}

describe('mapSnapshot', () => {
  const rows: ReadonlyArray<{
    readonly name: string
    readonly s: CastReceiverSnapshot
    readonly state: string
    readonly contentId: string | null
  }> = [
    {
      name: 'PLAYING is playing',
      s: snap({ playerState: 'PLAYING', contentId: 'u1' }),
      state: 'playing',
      contentId: 'u1',
    },
    {
      name: 'a signed link is published without what opens it',
      s: snap({
        playerState: 'PLAYING',
        contentId: 'https://hub.example/link/file/m7?u=ann&exp=9&sig=abc',
      }),
      state: 'playing',
      contentId: 'https://hub.example/link/file/m7',
    },
    {
      name: 'PAUSED is paused',
      s: snap({ playerState: 'PAUSED', contentId: 'u1' }),
      state: 'paused',
      contentId: 'u1',
    },
    {
      name: 'BUFFERING is buffering',
      s: snap({ playerState: 'BUFFERING', contentId: 'u1' }),
      state: 'buffering',
      contentId: 'u1',
    },
    {
      name: 'IDLE + FINISHED is idle and keeps the content id',
      s: snap({ playerState: 'IDLE', idleReason: 'FINISHED', contentId: 'u1' }),
      state: 'idle',
      contentId: 'u1',
    },
    {
      name: 'another app running is on, with no content id',
      s: snap({ appId: 'ABCD1234', playerState: 'IDLE', contentId: 'u1' }),
      state: 'on',
      contentId: null,
    },
    {
      name: 'no app is idle',
      s: snap({ appId: null, sessionId: null }),
      state: 'idle',
      contentId: null,
    },
  ]
  for (const row of rows) {
    it(row.name, () => {
      const out = mapSnapshot(row.s, NOW)
      expect(out.state).toBe(row.state)
      expect(out.contentId).toBe(row.contentId)
    })
  }

  it('keeps an unknown time as null, never 0', () => {
    const out = mapSnapshot(snap({ playerState: 'PLAYING' }), NOW)
    expect(out.position).toBeNull()
    expect(out.duration).toBeNull()
    expect(out.positionUpdatedAt).toBeNull()
  })

  it('maps the receiver idle reason, and only on an idle player', () => {
    const idle = (idleReason: string) => mapSnapshot(snap({ playerState: 'IDLE', idleReason }), NOW)
    expect(idle('FINISHED').idleReason).toBe('finished')
    expect(idle('CANCELLED').idleReason).toBe('stopped')
    expect(idle('ERROR').idleReason).toBe('error')
    expect(idle('INTERRUPTED').idleReason).toBe('interrupted')
    expect(idle('SOMETHING_NEW').idleReason).toBeNull()
    expect(
      mapSnapshot(snap({ playerState: 'PLAYING', idleReason: 'FINISHED' }), NOW).idleReason,
    ).toBeNull()
  })

  it('a pending media status keeps the previous slice and follows only the volume', () => {
    const playing = mapSnapshot(
      snap({
        playerState: 'PLAYING',
        contentId: 'u',
        currentTimeMs: 5_000,
        positionReportedAtMs: NOW,
      }),
      NOW,
    )
    const out = mapSnapshot(
      snap({ mediaPending: true, volume: 0.5, muted: false }),
      NOW + 1,
      playing,
    )
    expect(out).toMatchObject({
      state: 'playing',
      contentId: 'u',
      position: 5_000,
      volumeLevel: 50,
    })
    expect(mapSnapshot(snap({ mediaPending: true }), NOW, null).state).toBe('on')
  })

  it('carries a known time, stamps positionUpdatedAt with the report and lastChangedAt with now', () => {
    const out = mapSnapshot(
      snap({
        playerState: 'PLAYING',
        currentTimeMs: 12_500,
        positionReportedAtMs: NOW - 3_000,
        durationMs: 90_000,
      }),
      NOW,
    )
    expect(out.position).toBe(12_500)
    expect(out.duration).toBe(90_000)
    expect(out.positionUpdatedAt).toBe(NOW - 3_000)
    expect(out.lastChangedAt).toBe(NOW)
  })

  it('reports volume as 0..100 and mute as a reading; null stays null', () => {
    const known = mapSnapshot(snap({ volume: 0.4, muted: true }), NOW)
    expect(known.volumeLevel).toBe(40)
    expect(known.isMuted).toBe(true)
    expect(known.muteReadback).toBe(true)
    const unknown = mapSnapshot(snap({}), NOW)
    expect(unknown.volumeLevel).toBeNull()
    expect(unknown.isMuted).toBeNull()
    expect(unknown.muteReadback).toBe(false)
  })
})
