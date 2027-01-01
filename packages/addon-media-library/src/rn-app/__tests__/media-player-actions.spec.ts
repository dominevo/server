import { describe, expect, it } from 'vitest'
import {
  playerAction,
  playerActionRows,
  playerMoreRows,
  type PlayerActionId,
  type PlayerActionState,
} from '../media-player-actions.js'

const PHONE: PlayerActionState = {
  wide: false,
  hasChapters: true,
  hasNext: true,
  hasQueue: true,
  sleeping: false,
  pip: true,
  cast: true,
  fullscreenAvailable: false,
  fullscreen: false,
  keysOpen: false,
}

describe('playerActionRows', () => {
  it('a phone has play-on-TV, picture in picture and the three dots on top', () => {
    const rows = playerActionRows(PHONE)
    expect(rows.top).toEqual(['cast', 'pip', 'more'])
    expect(rows.bottom).toEqual(['tracks', 'queue', 'next'])
    expect(rows.leadingNext).toBe(false)
  })

  it('the three dots hold what left the rows: speed, sleep, lock, chapters, the details', () => {
    expect(playerMoreRows({ hasChapters: true })).toEqual([
      'speed',
      'sleep',
      'lock',
      'chapters',
      'details',
    ])
    expect(playerMoreRows({ hasChapters: false })).toEqual(['speed', 'sleep', 'lock', 'details'])
  })

  it('a film alone has no queue and no next under the bar', () => {
    const rows = playerActionRows({ ...PHONE, hasQueue: false, hasNext: false })
    expect(rows.bottom).toEqual(['tracks'])
  })

  it('a button under the bar says its name and what is chosen', () => {
    const noop = (): void => undefined
    const on: Record<PlayerActionId, () => void> = {
      cast: noop,
      tracks: noop,
      pip: noop,
      speed: noop,
      lock: noop,
      'subtitle-style': noop,
      sleep: noop,
      chapters: noop,
      next: noop,
      keys: noop,
      fullscreen: noop,
      queue: noop,
      more: noop,
      details: noop,
    }
    const t = (key: string): string => key
    const input = { speed: '1×', values: { tracks: 'Italian · Off', next: 'Episode 2' }, on }
    expect(playerAction('tracks', t, PHONE, input).value).toBe('Italian · Off')
    expect(playerAction('next', t, PHONE, input)).toMatchObject({
      caption: 'media.player.nextShort',
      value: 'Episode 2',
    })
    expect(playerAction('queue', t, PHONE, input).value).toBeUndefined()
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
      'queue',
      'details',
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
      hasQueue: false,
      pip: false,
      cast: false,
      fullscreenAvailable: false,
    })
    expect(rows.bottom).toEqual(['speed', 'tracks', 'subtitle-style', 'sleep', 'details', 'keys'])
    expect(rows.leadingNext).toBe(false)
    const phone = playerActionRows({
      ...PHONE,
      hasChapters: false,
      hasNext: false,
      pip: false,
      cast: false,
    })
    expect(phone.top).toEqual(['more'])
    expect(phone.bottom).toEqual(['tracks', 'queue'])
  })
})
