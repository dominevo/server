/**
 * planning#1499: the labels a box offers to choose from. The app preselects the current one and drops the
 * whole list unless exactly one entry is current and its id is `correct`.
 *
 * Disarm: leave the group on a current animal -> "never in a group" fails; look the word up without its
 * macro -> the person named Cat becomes a cat; read deer through the kind dictionary only -> the Italian case fails;
 * read the box's own class with `toVerdictClassTiers` -> the forklift is an animal.
 */
import { describe, expect, it } from 'vitest'
import { labelsOfBox } from '../review-labels.js'
import { NcTextCatalog } from '../text-catalog.js'

const en = new NcTextCatalog()
const it_ = new NcTextCatalog({ language: 'it' })
const box = (className: string, label: string | null = null) => ({ className, label })
const ids = (className: string, label: string | null = null) =>
  labelsOfBox(box(className, label), en).map((l) => l.id)

describe('labelsOfBox', () => {
  it('is the approved list, in order, in the language of the texts', () => {
    expect(labelsOfBox(box('animal', 'dog'), it_)).toEqual([
      { id: 'wrong-as:person', class: 'person', text: 'Persona' },
      { id: 'wrong-as:vehicle', class: 'vehicle', text: 'Veicolo' },
      { id: 'wrong-as:package', class: 'package', text: 'Pacco' },
      { id: 'correct', class: 'dog', text: 'Cane', current: true },
      { id: 'wrong-as:cat', class: 'cat', text: 'Gatto' },
      { id: 'wrong-as:bird', class: 'bird', text: 'Uccello' },
      { id: 'wrong-as:horse', class: 'horse', text: 'Cavallo', group: 'animal' },
      { id: 'wrong-as:deer', class: 'deer', text: 'Cervo', group: 'animal' },
      { id: 'wrong-as:cow', class: 'cow', text: 'Mucca', group: 'animal' },
      { id: 'wrong-as:sheep', class: 'sheep', text: 'Pecora', group: 'animal' },
      { id: 'wrong-as:squirrel', class: 'squirrel', text: 'Scoiattolo', group: 'animal' },
      { id: 'wrong-as:animal', class: 'animal', text: 'Un altro', group: 'animal' },
      { id: 'wrong', class: 'none', text: 'Niente' },
    ])
    expect(labelsOfBox(box('dog'), en).find((l) => l.current)?.text).toBe('Dog')
  })

  it('has exactly one current entry, called correct and never in a group, whatever the box', () => {
    const boxes: ReadonlyArray<readonly [string, string | null]> = [
      ['person', null],
      ['person', 'Marco'],
      ['person', 'Cat'],
      ['vehicle', 'car'],
      ['car', null],
      ['vehicle', 'AB-123'],
      ['animal', null],
      ['animal', 'Animal'],
      ['animal', 'horse'],
      ['deer', null],
      ['animal', 'squirrel'],
      ['animal', 'raccoon'],
      ['package', null],
      ['face', null],
      ['constructor', null],
    ]
    for (const [className, label] of boxes) {
      const labels = labelsOfBox(box(className, label), en)
      const current = labels.filter((l) => l.current === true)
      expect([className, label, current.length]).toEqual([className, label, 1])
      expect(current[0]?.id).toBe('correct')
      expect(current[0]).not.toHaveProperty('group')
      expect(labels.filter((l) => l.id === 'correct')).toHaveLength(1)
      expect(new Set(labels.map((l) => l.id)).size).toBe(labels.length)
      expect(labels.at(-1)?.id).toBe('wrong')
    }
  })

  it('a current animal of the group stands in the main list, before the others', () => {
    const horse = labelsOfBox(box('animal', 'horse'), en)
    expect(horse[6]).toEqual({ id: 'correct', class: 'horse', text: 'Horse', current: true })
    expect(horse.slice(7, -1).every((l) => l.group === 'animal')).toBe(true)
    expect(horse.map((l) => l.id)).toContain('wrong-as:animal')
    const plain = labelsOfBox(box('animal'), en)
    expect(plain[6]).toEqual({ id: 'correct', class: 'animal', text: 'Animal', current: true })
    expect(plain.map((l) => l.id)).not.toContain('wrong-as:animal')
  })

  it('a word outside the list takes the place of its macro entry', () => {
    const car = labelsOfBox(box('vehicle', 'car'), it_)
    expect(car[1]).toEqual({ id: 'correct', class: 'car', text: 'Auto', current: true })
    expect(ids('vehicle', 'car')).not.toContain('wrong-as:vehicle')
    const raccoon = labelsOfBox(box('animal', 'raccoon'), en)
    expect(raccoon[6]).toEqual({ id: 'correct', class: 'raccoon', text: 'Raccoon', current: true })
    expect(ids('animal', 'raccoon')).not.toContain('wrong-as:animal')
  })

  it('a detector class with no macro is its own word and takes the place of nothing', () => {
    for (const [className, text] of [
      ['license_plate', 'License plate'],
      ['forklift', 'Forklift'],
    ] as const) {
      const labels = labelsOfBox(box(className), en)
      expect(labels[6]).toEqual({ id: 'correct', class: className, text, current: true })
      expect(ids(className)).toEqual(
        expect.arrayContaining(['wrong-as:person', 'wrong-as:vehicle', 'wrong-as:animal']),
      )
    }
  })

  it('a name or a plate is its own word, with the icon of what carries it', () => {
    expect(labelsOfBox(box('person', 'Cat'), en)[0]).toEqual({
      id: 'correct',
      class: 'person',
      text: 'Cat',
      current: true,
    })
    expect(ids('person', 'Cat')).toContain('wrong-as:cat')
    expect(labelsOfBox(box('vehicle', 'AB-123'), en)[1]).toMatchObject({
      class: 'vehicle',
      text: 'AB-123',
    })
  })
})
