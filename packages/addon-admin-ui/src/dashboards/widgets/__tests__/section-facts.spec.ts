import { describe, expect, it } from 'vitest'
import { lampOff, lampOn, offline, reading, text, tile } from '../../__fixtures__/tiles'
import { sectionFacts } from '../section-facts'

const write = (value: number): string => value.toFixed(1)
const thermostat = tile(103, {
  kind: 'climate',
  thermal: { current: 19.5, target: 21, targetRange: null, unit: '°C' },
})

describe('sectionFacts', () => {
  it('takes one of each kind, the sensor before the thermostat', () => {
    const tiles = [
      thermostat,
      reading(101, 'humidity', 'Humidity', '48%'),
      reading(102, 'temperature', 'Temperature', '20.9°'),
      lampOn(104),
      lampOn(105),
      lampOff(106),
    ]
    expect(sectionFacts(tiles, 3, write)).toEqual([
      { kind: 'temperature', text: '20.9°' },
      { kind: 'humidity', text: '48%' },
      { kind: 'lights', text: '2' },
    ])
    expect(sectionFacts(tiles, 2, write)).toHaveLength(2)
    expect(sectionFacts([thermostat], 3, write)).toEqual([{ kind: 'temperature', text: '19.5°' }])
  })

  it('says nothing of what is unknown, offline or off, nor of two people at once', () => {
    const unknown = { ...reading(101, 'temperature', 'T', '—'), state: 'unknown' }
    const person = tile(108, { kind: 'presence', state: 'home', stateText: text('Home') })
    expect(sectionFacts([unknown, offline(102), lampOff(103)], 3, write)).toEqual([])
    expect(sectionFacts([person], 3, write)).toEqual([{ kind: 'presence', text: 'Home' }])
    expect(sectionFacts([person, person], 3, write)).toEqual([])
  })
})
