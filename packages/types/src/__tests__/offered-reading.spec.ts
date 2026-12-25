/** What of a device's state somebody may name (planning#765). */
import { describe, expect, it } from 'vitest'
import {
  offeredFieldsOf,
  offeredKey,
  offeredState,
  offeredValue,
} from '../device/offered-reading.js'

const ADDRESS = 'rtsp://someone:hunter2@camera.test/live'
const offered = offeredFieldsOf({
  caps: [
    {
      cap: 'meter',
      fields: [
        { path: 'power', quantity: 'power' },
        { path: 'link' },
        { path: 'nested.on' },
        { path: 'mixed' },
        { path: 'gone' },
        { path: 'rows', item: true },
      ],
    },
    { cap: 'meter-two', fields: [{ path: 'power' }] },
  ],
})
const STATE = {
  power: 0,
  link: ADDRESS,
  nested: { on: null, secret: 'hunter2' },
  mixed: [{ url: ADDRESS }],
  rows: 3,
  password: 'hunter2',
}
const at = (path: string): unknown => offeredValue(STATE, 'meter', path, offered)

describe('a named field', () => {
  it('is read when the device offers it, with what it measures', () => {
    expect(at('power')).toBe(0)
    expect(at('nested.on')).toBeNull()
    expect(offered.get(offeredKey('meter', 'power'))).toBe('power')
  })

  it('is the same nothing when it is not offered, not there or not one value', () => {
    for (const path of ['password', 'nested.secret', 'rows', 'mixed', 'mixed.0.url', 'gone', 'no'])
      expect(at(path)).toBeUndefined()
  })

  it('never shows the credentials of an address', () => {
    expect(at('link')).toBe('rtsp://camera.test/live')
  })

  it('leaves a whole state with nothing else in it', () => {
    expect(offeredState(STATE, 'meter', offered)).toEqual({
      power: 0,
      link: 'rtsp://camera.test/live',
      nested: { on: null },
    })
    expect(offeredState(null, 'meter', offered)).toEqual({})
  })
})
