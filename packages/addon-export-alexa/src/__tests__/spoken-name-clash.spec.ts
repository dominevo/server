import { describe, expect, it } from 'vitest'
import { spokenNameClashes } from '../spoken-name-clash.js'

describe('spokenNameClashes', () => {
  const others = [
    { deviceId: 2, name: 'Luce  Salotto' },
    { deviceId: 3, name: 'Ventilatore' },
  ]

  it('matches ignoring case and spacing', () => {
    expect(spokenNameClashes({ deviceId: 1, name: 'luce salotto' }, others)).toEqual([others[0]])
  })

  it('does not clash a device with itself or a different name', () => {
    expect(spokenNameClashes({ deviceId: 2, name: 'Luce Salotto' }, others)).toEqual([])
    expect(spokenNameClashes({ deviceId: 1, name: 'Luce' }, others)).toEqual([])
  })
})
