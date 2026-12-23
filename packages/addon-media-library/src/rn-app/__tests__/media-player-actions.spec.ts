import { describe, expect, it } from 'vitest'
import { playerActionRows, type PlayerActionState } from '../media-player-actions.js'

const PHONE: PlayerActionState = {
  wide: false,
  hasChapters: true,
  hasNext: true,
  sleeping: false,
  pip: true,
  cast: true,
  fullscreenAvailable: false,
  fullscreen: false,
  keysOpen: false,
}

describe('playerActionRows', () => {
  it('a phone keeps play-on-TV, the tracks and picture in picture on top', () => {
    const rows = playerActionRows(PHONE)
    expect(rows.top).toEqual(['cast', 'tracks', 'pip'])
    expect(rows.bottom).toEqual(['speed', 'lock', 'subtitle-style', 'sleep', 'chapters', 'next'])
    expect(rows.leadingNext).toBe(false)
  })

  it('a phone never shows the keys or full screen buttons', () => {
    const rows = playerActionRows({ ...PHONE, fullscreenAvailable: true })
    expect([...rows.top, ...rows.bottom]).not.toContain('keys')
    expect([...rows.top, ...rows.bottom]).not.toContain('fullscreen')
  })

  it('a computer has one row: no lock, the keys, and full screen last', () => {
    const rows = playerActionRows({ ...PHONE, wide: true, fullscreenAvailable: true })
    expect(rows.top).toEqual([])
    expect(rows.bottom).toEqual([
      'speed',
      'chapters',
      'tracks',
      'subtitle-style',
      'sleep',
      'cast',
      'keys',
      'pip',
      'fullscreen',
    ])
    expect(rows.leadingNext).toBe(true)
  })

  it('leaves out what this device or this file does not have', () => {
    const rows = playerActionRows({
      ...PHONE,
      wide: true,
      hasChapters: false,
      hasNext: false,
      pip: false,
      cast: false,
      fullscreenAvailable: false,
    })
    expect(rows.bottom).toEqual(['speed', 'tracks', 'subtitle-style', 'sleep', 'keys'])
    expect(rows.leadingNext).toBe(false)
    const phone = playerActionRows({
      ...PHONE,
      hasChapters: false,
      hasNext: false,
      pip: false,
      cast: false,
    })
    expect(phone.top).toEqual(['tracks'])
    expect(phone.bottom).toEqual(['speed', 'lock', 'subtitle-style', 'sleep'])
  })
})
