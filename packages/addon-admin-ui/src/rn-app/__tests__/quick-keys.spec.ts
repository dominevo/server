/** Which keys a remote-style tile draws: by its size, and only those the layout of the device has. */
import { describe, expect, it } from 'vitest'
import { drawsKeys, quickFormOf, quickKeySet, repeats } from '../../dashboards/model/quick-keys'

const ALL = new Set([
  'power',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
  'up',
  'down',
  'left',
  'right',
  'ok',
  'home',
  'menu',
])
const set = (w: number, h: number, roles: ReadonlySet<string> = ALL, off = false) =>
  quickKeySet(quickFormOf({ w, h }), roles, off)

describe('the keys by the size of the tile', () => {
  it('has none on one cell', () => {
    expect(drawsKeys(set(1, 1))).toBe(false)
  })

  it('has the power on two by one', () => {
    expect(set(2, 1)).toEqual({ power: 'power', volume: {}, channel: {}, arrows: [] })
  })

  it('has the volume and the power on four by one', () => {
    expect(set(4, 1)).toEqual({
      power: 'power',
      volume: { up: 'volume_up', down: 'volume_down' },
      channel: {},
      arrows: [],
    })
  })

  it('has the volume and the channels on two by two', () => {
    expect(set(2, 2)).toEqual({
      volume: { up: 'volume_up', down: 'volume_down' },
      channel: { up: 'channel_up', down: 'channel_down' },
      arrows: [],
    })
  })

  it('has the arrows, ok, power, home, volume and channels on four by two', () => {
    expect(set(4, 2)).toEqual({
      power: 'power',
      home: 'home',
      volume: { up: 'volume_up', down: 'volume_down' },
      channel: { up: 'channel_up', down: 'channel_down' },
      arrows: ['up', 'down', 'left', 'right', 'ok'],
    })
  })

  it('takes the largest set that fits another size', () => {
    expect(set(3, 1)).toEqual(set(2, 1))
    expect(set(3, 2)).toEqual(set(2, 2))
    expect(set(4, 3)).toEqual(set(4, 2))
    expect(set(1, 3)).toEqual(set(1, 1))
  })
})

describe('the keys the layout does not have', () => {
  it('are not there', () => {
    const poor = new Set(['volume_up', 'ok'])
    expect(set(4, 2, poor)).toEqual({ volume: { up: 'volume_up' }, channel: {}, arrows: ['ok'] })
    expect(drawsKeys(set(2, 1, poor))).toBe(false)
  })

  it('leaves nothing to draw where it has none of them', () => {
    expect(drawsKeys(set(4, 2, new Set(['menu'])))).toBe(false)
  })

  it('takes the discrete power that turns the device the other way', () => {
    const discrete = new Set(['power_on', 'power_off'])
    expect(set(2, 1, discrete, true).power).toBe('power_on')
    expect(set(2, 1, discrete, false).power).toBe('power_off')
    expect(set(2, 1, new Set(['power_off']), true).power).toBe('power_off')
  })
})

describe('what repeats while held', () => {
  it('is the arrows, the volume and the channels', () => {
    expect([...ALL].filter(repeats).toSorted()).toEqual(
      [
        'channel_down',
        'channel_up',
        'down',
        'left',
        'right',
        'up',
        'volume_down',
        'volume_up',
      ].toSorted(),
    )
  })
})
