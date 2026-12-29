import { describe, expect, it } from 'vitest'
import { pickOf, pickOptions } from '../chat-pick.js'
import { FakeEngine } from './host-stubs/fake-engine.js'

const engine = new FakeEngine()
const DEVICE = engine.model('device', 'Questo telefono', { owner: null, reach: 'device' })
const HOUSE = engine.model('m1', 'Quercia 30')
const MINE = engine.model('m2', 'Orizzonte', { owner: 'mine', reach: 'hub-cloud' })
const ids = (ownFirst: boolean) =>
  pickOptions({ choices: [HOUSE, DEVICE, MINE], picked: 'auto', ownFirst }).map(({ pick }) =>
    pick === 'auto' ? pick : pick.id,
  )

describe('who can be picked', () => {
  it('Automatic first, then this device, then the side the person wants first', () => {
    expect(ids(true)).toEqual(['auto', 'device', 'm2', 'm1'])
    expect(ids(false)).toEqual(['auto', 'device', 'm1', 'm2'])
  })

  it('one that cannot answer says why; one that only asks for a yes can be picked', () => {
    const off = engine.model('m3', 'Lince', {
      availability: { state: 'unavailable', reason: 'images-not-supported' },
    })
    const why = pickOptions({ choices: [HOUSE, off], picked: 'auto', ownFirst: true })
    expect(why.map((option) => option.why)).toEqual([null, null, 'images-not-supported'])
  })

  it('one that is gone stays the picked one, and nobody takes its place', () => {
    const picked = { id: 'old', label: 'Vecchio' }
    const options = pickOptions({ choices: [HOUSE], picked, ownFirst: true })
    expect(options.filter((option) => option.picked)).toEqual([
      { pick: picked, picked: true, why: 'gone', choice: null },
    ])
  })

  it('an id is never made up or read: it keeps the name of the list, or none', () => {
    expect(pickOf('auto', [HOUSE])).toBe('auto')
    expect(pickOf('m1', [HOUSE])).toEqual({ id: 'm1', label: 'Quercia 30' })
    expect(pickOf('gone', [HOUSE])).toEqual({ id: 'gone', label: '' })
  })
})
