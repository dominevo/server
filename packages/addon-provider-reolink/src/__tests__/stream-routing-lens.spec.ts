import { describe, expect, it } from 'vitest'
import { buildCamStreamId, buildStreamIds, parseCamStreamId } from '../stream-routing.js'

describe("stream ids — the wide lens (and no lens) keep today's id exactly", () => {
  it.each([
    ['native', 0, 'main', 1, 'native:main'],
    ['native', 0, 'sub', 1, 'native:sub'],
    ['rtsp', 0, 'ext', 1, 'rtsp:ext'],
    ['flv', 3, 'main', 4, 'flv:ch3-main'],
    ['native', 0, 'sub', 2, 'native:ch0-sub'],
  ] as const)('%s ch%i %s count %i is %s with no lens and with wide', (kind, ch, profile, n, id) => {
    expect(buildCamStreamId(kind, ch, profile, n)).toBe(id)
    expect(buildCamStreamId(kind, ch, profile, n, 'wide')).toBe(id)
    expect(parseCamStreamId(id, ch)).toEqual({ kind, channel: ch, profile })
  })

  it('a non-lens id parses with no lens field at all', () => {
    expect(parseCamStreamId('native:ch2-main', 0)).not.toHaveProperty('lens')
  })

  it('the synthetic stream list of a single-channel camera is unchanged', () => {
    expect(buildStreamIds(1).map((s) => s.id)).toEqual(['native:main', 'native:sub'])
  })
})

describe('stream ids — the tele lens carries a lens segment', () => {
  it('standalone tele (channel 1, one channel per camera) never collides with wide', () => {
    const wide = buildCamStreamId('native', 0, 'main', 1, 'wide')
    const tele = buildCamStreamId('native', 1, 'main', 1, 'tele')
    expect(wide).toBe('native:main')
    expect(tele).toBe('native:tele-main')
    expect(parseCamStreamId(tele, 1)).toEqual({
      kind: 'native',
      channel: 1,
      profile: 'main',
      lens: 'tele',
    })
  })

  it('behind a hub, wide and tele share channel 3 and differ only by the lens segment', () => {
    const wide = buildCamStreamId('native', 3, 'sub', 8, 'wide')
    const tele = buildCamStreamId('native', 3, 'sub', 8, 'tele')
    expect(wide).toBe('native:ch3-sub')
    expect(tele).toBe('native:ch3-tele-sub')
    expect(parseCamStreamId(tele, 0)).toEqual({
      kind: 'native',
      channel: 3,
      profile: 'sub',
      lens: 'tele',
    })
  })

  it('round-trips every kind and profile for the tele lens', () => {
    for (const kind of ['native', 'rtsp', 'rtmp', 'flv'] as const) {
      for (const profile of ['main', 'sub', 'ext'] as const) {
        for (const count of [1, 4]) {
          const id = buildCamStreamId(kind, 2, profile, count, 'tele')
          expect(parseCamStreamId(id, 2)).toEqual({ kind, channel: 2, profile, lens: 'tele' })
        }
      }
    }
  })

  it('the synthetic stream list of a tele camera names the lens', () => {
    expect(buildStreamIds(1, 'tele').map((s) => s.id)).toEqual([
      'native:tele-main',
      'native:tele-sub',
    ])
  })

  it('an unknown lens segment is not an id of ours', () => {
    expect(parseCamStreamId('native:ch1-zoom-main', 0)).toBeNull()
  })
})
