/**
 * What a person says, matched with what the home calls it (planning#1665).
 *
 * Disarm checks: the small words kept; the room or the kind left out of the match; the stem dropped;
 * things that fit by room listed among those that fit by name.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { closestNames, findNamed, kindWordsOf, meansEverything, type Named } from '../home-names.js'

const thing = (name: string, room: string | null, type: DeviceType, contact = false): Named => ({
  name,
  room,
  kindWords: kindWordsOf(type, contact),
})
const HOME: readonly Named[] = [
  thing('Luce tavolo', 'Cucina', DeviceType.Light),
  thing('Finestra cucina', 'Cucina', DeviceType.Sensor, true),
  thing('Lampada divano', 'Soggiorno', DeviceType.Light),
  thing('Porta ingresso', 'Soggiorno', DeviceType.Lock),
  thing('Portone garage', 'Garage', DeviceType.Cover),
  thing('Camera garage', 'Garage', DeviceType.Camera),
  thing('Camera giardino', 'Giardino', DeviceType.Camera),
  thing('Desk lamp', 'Study', DeviceType.Light),
  thing('Rollo links', 'Küche', DeviceType.Cover),
]
const best = (asked: string) => findNamed(HOME, asked, (one) => one).best.map((found) => found.name)

describe('what a person calls a thing', () => {
  it.each([
    ['portone del garage', ['Portone garage']],
    ["porta d'ingresso", ['Porta ingresso']],
    ["la porta dell'ingresso", ['Porta ingresso']],
    ['luce cucina', ['Luce tavolo']],
    ['le luci della cucina', ['Luce tavolo']],
    ['telecamera giardino', ['Camera giardino']],
    ['le telecamere', ['Camera garage', 'Camera giardino']],
    ['the lamp in the study', ['Desk lamp']],
    ['study lights', ['Desk lamp']],
    ['Rollladen in der Küche', ['Rollo links']],
    ['INGRESSO porta', ['Porta ingresso']],
    ['finestre', ['Finestra cucina']],
    ['tutte le finestre', ['Finestra cucina']],
    ['all cameras', ['Camera garage', 'Camera giardino']],
    ['every light in the study', ['Desk lamp']],
    ['tutte le telecamere di casa', ['Camera garage', 'Camera giardino']],
  ])('finds "%s"', (asked, names) => {
    expect(best(asked)).toEqual(names)
  })

  it('does not find a thing for a word that fits nowhere', () => {
    expect(best('luce mansarda')).toEqual([])
    expect(best('portone cucina')).toEqual([])
  })

  it('a word for all of them alone finds nothing here: a change never means the whole home', () => {
    expect(best('tutte')).toEqual([])
    expect(best('everything')).toEqual([])
    expect(best('luce mansarda di casa')).toEqual([])
  })

  it('knows when nothing says which', () => {
    const vague = ['', '*', 'tutte', 'all of them', 'le telecamere', 'casa', 'tutte in giardino']
    expect(vague.map(meansEverything)).toEqual([true, true, true, true, false, true, false])
  })

  it('takes the ones said by their name, and names the others beside them', () => {
    const things = [
      thing('Lampadario', 'Cucina', DeviceType.Light),
      thing('Luce cucina', 'Cucina', DeviceType.Light),
    ]
    const found = findNamed(things, 'luce cucina', (one) => one)
    expect(found.best.map(({ name }) => name)).toEqual(['Luce cucina'])
    expect(found.others.map(({ name }) => name)).toEqual(['Lampadario'])
  })

  it('puts the name with nothing else in it first', () => {
    const things = ['Faro camera garage', 'Camera garage'].map((name) =>
      thing(name, null, DeviceType.Camera),
    )
    const found = findNamed(things, 'camera garage', (one) => one)
    expect(found.best.map(({ name }) => name)).toEqual(['Camera garage', 'Faro camera garage'])
  })

  it('answers a name nobody has with the nearest', () => {
    expect(closestNames(HOME, 'portone garag', 2)).toEqual(['Portone garage', 'Camera garage'])
    expect(closestNames(HOME, 'luce del divano grande', 1)).toEqual(['Lampada divano'])
    expect(closestNames([], 'luce', 3)).toEqual([])
  })
})
