/** What a table looks like for its size, and what is copied, read and found of it. */
import { describe, expect, it } from 'vitest'
import type { TableBlock } from '../blocks.js'
import { findRows, layoutOf, linesOf, sidesOf, spokenRow, tableAsText } from '../table.js'

const table = (head: readonly string[], ...rows: readonly (readonly string[])[]): TableBlock => ({
  kind: 'table',
  head,
  align: head.map(() => null),
  rows,
  open: false,
})
const LETTERS = { size: 14, padding: 12 }
const PHOTOS = table(
  ['Formato', 'Una foto', 'Mille foto'],
  ['JPEG', '4 MB', '4 GB'],
  ['RAW', '25 MB', '25 GB'],
)
const PLANTS = table(
  ['Pianta', 'Luce', 'Acqua', 'Altezza', 'Fioritura', 'Nota'],
  ['Lavanda', 'Pieno sole', '1 volta', '60 cm', 'Giugno', 'Teme i ristagni'],
  ['Felce', 'Ombra', '3 volte', '80 cm', '', "Ama l'umidità"],
)

describe('sides', () => {
  it('numbers go to the right, the name of the row never by itself', () => {
    expect(sidesOf(PHOTOS)).toEqual(['left', 'right', 'right'])
    expect(sidesOf(PLANTS)).toEqual(['left', 'left', 'right', 'right', 'left', 'left'])
    expect(sidesOf(table(['#', 'x'], ['1', '3 eggs and a good deal of milk']))).toEqual([
      'left',
      'left',
    ])
    expect(sidesOf(table(['a', 'b'], ['1', '**~€ 1.200**'], ['2', '-3 %']))).toEqual([
      'left',
      'right',
    ])
    expect(sidesOf(table(['a', 'b']))).toEqual(['left', 'left'])
  })

  it('the answer decides when it says so', () => {
    expect(sidesOf({ ...PHOTOS, align: ['right', 'left', 'center'] })).toEqual([
      'right',
      'left',
      'center',
    ])
  })
})

describe('widths', () => {
  it('a narrow one fills the room exactly', () => {
    const { wide, widths } = layoutOf(PHOTOS, 350, LETTERS)
    expect(wide).toBe(false)
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeCloseTo(350)
  })

  it('a wide one does not fit a phone, and does a computer', () => {
    const { wide, widths } = layoutOf(PLANTS, 350, LETTERS)
    expect(wide).toBe(true)
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeGreaterThan(350)
    expect(layoutOf(PLANTS, 700, LETTERS).wide).toBe(false)
  })

  it('the edge of a wide one cuts the words of a column, whatever the room', () => {
    const weekly = table(
      ['Pianta', 'Luce', 'Acqua', 'Altezza', 'Nota'],
      ['Ortensia', "Mezz'ombra", '3 volte a settimana', '1,5 m', 'Terreno acido e fresco'],
    )
    for (const plants of [PLANTS, weekly])
      for (let room = 200; room < 420; room += 1) {
        const { widths } = layoutOf(plants, room, LETTERS)
        let edge = 0
        for (const width of widths.slice(0, -1)) {
          edge += width
          // The air of a column: at both its sides, and what its words leave free. Past it, a letter is seen.
          const air = 12 + 0.2 * (width - 24)
          expect(room - edge > -air && room - edge < 12 + 7, `${room}: ${edge}`).toBe(false)
        }
      }
    // Here by the next column showing a little.
    const { widths } = layoutOf(weekly, 348, LETTERS)
    expect(widths.slice(0, 3).reduce((sum, width) => sum + width, 0)).toBeCloseTo(348 - 40)
  })

  it('two columns of sentences wrap instead of scrolling, and larger letters need more room', () => {
    const words = 'una frase piuttosto lunga che va a capo'
    expect(layoutOf(table(['a', 'b'], [words, words]), 350, LETTERS).wide).toBe(false)
    expect(layoutOf(PHOTOS, 350, { size: 42, padding: 12 }).wide).toBe(true)
  })
})

it('is copied with tabs, without the signs', () => {
  expect(tableAsText(table(['a', 'b'], ['**x**', '[y](https://e.org)<br>z']))).toBe('a\tb\nx\ty z')
})

it('a row is read as column and value, without the empty ones', () => {
  expect(spokenRow(PLANTS.head, PLANTS.rows[1] ?? [])).toBe(
    "Pianta: Felce, Luce: Ombra, Acqua: 3 volte, Altezza: 80 cm, Nota: Ama l'umidità",
  )
})

it('a row of the list: its name, then three values a line', () => {
  expect(linesOf(PLANTS.rows[0] ?? [])).toEqual({
    title: 'Lavanda',
    lines: [
      ['Pieno sole', '1 volta', '60 cm'],
      ['Giugno', 'Teme i ristagni'],
    ],
  })
  expect(linesOf(PLANTS.rows[1] ?? [])).toEqual({
    title: 'Felce',
    lines: [['Ombra', '3 volte', '80 cm'], ["Ama l'umidità"]],
  })
  expect(linesOf(['', 'x'])).toEqual({ title: 'x', lines: [] })
})

it('finds a word in any column, whatever its accents and capitals', () => {
  expect(findRows(PLANTS, 'UMIDITA')).toEqual([PLANTS.rows[1]])
  expect(findRows(PLANTS, ' ')).toEqual(PLANTS.rows)
  expect(findRows(PLANTS, 'xyz')).toEqual([])
})
