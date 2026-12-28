import { describe, expect, it } from 'vitest'
import {
  fieldsOfTexts,
  matchesTolerantly,
  tolerantFilter,
  tolerantSearch,
  type TolerantSearchFields,
} from '../tolerant-search.js'
import vectors from '../tolerant-search-vectors.json'

describe('tolerant search, the shared vectors', () => {
  it.each(vectors.cases)('$rule: "$query"', ({ query, items, finds }) => {
    const rows: readonly TolerantSearchFields[] = items
    expect(tolerantSearch(rows, query, (row) => row).map((row) => row.name)).toEqual(finds)
  })
})

describe('tolerantFilter', () => {
  it('finds what the search finds and keeps the order of the list', () => {
    const names = ['Posta', 'Seconda porta', 'Luce', 'Porta']
    const fieldsOf = (name: string) => ({ name })
    expect(tolerantFilter(names, 'porta', fieldsOf)).toEqual(['Posta', 'Seconda porta', 'Porta'])
    expect(tolerantFilter(names, ' ', fieldsOf)).toBe(names)
  })
})

describe('matchesTolerantly', () => {
  it('takes absent fields for nothing', () => {
    expect(matchesTolerantly('null', { name: 'Porta', details: [null, undefined, ''] })).toBe(false)
    expect(matchesTolerantly('', { name: '' })).toBe(true)
  })
})

describe('a very long query', () => {
  const rows = [{ name: 'Porta ingresso' }, { name: 'Luce' }]
  const search = (query: string) => tolerantSearch(rows, query, (row) => row).map((r) => r.name)

  it('is cut, never an error: the words past the limit do not count', () => {
    expect(search(`${'porta '.repeat(12)}zzzz`)).toEqual(['Porta ingresso'])
    expect(search(`${' '.repeat(5000)}porta`)).toEqual(['Porta ingresso'])
    expect(search('x'.repeat(100_000))).toEqual([])
  })

  it.each([
    ['words', 'contato prota '.repeat(20_000)],
    ['one word', 'contatoprota'.repeat(20_000)],
    ['signs', 'a-'.repeat(100_000)],
  ])('costs what a normal one does: %s', (_, query) => {
    const items = fleet(3000)
    const started = performance.now()
    tolerantSearch(items, query, (item) => item)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('fieldsOfTexts', () => {
  it('reads ids, serials, addresses and paths as codes, the rest as words', () => {
    expect(
      fieldsOfTexts(['Porta 12', 'LEQ1000042', '192.0.2.5', 'aa:bb', '/dev/video', 'Sensore']),
    ).toEqual({
      name: '',
      details: ['Porta 12', 'Sensore'],
      codes: ['LEQ1000042', '192.0.2.5', 'aa:bb', '/dev/video'],
    })
  })
})

/** 3,000 devices of a dozen kinds in twenty rooms: the size the picker must stay fluid at. */
function fleet(size: number) {
  const things = ['Luce', 'Tapparella', 'Porta', 'Finestra', 'Presa', 'Termostato', 'Telecamera']
  const kinds = ['Luce', 'Copertura', 'Sensore di contatto', 'Interruttore', 'Clima', 'Telecamera']
  const rooms = Array.from({ length: 20 }, (_, i) => `Stanza ${String.fromCharCode(97 + i)}rea`)
  return Array.from({ length: size }, (_, i) => ({
    name: `${things[i % things.length]} ${rooms[i % rooms.length]} ${i}`,
    details: [kinds[i % kinds.length], rooms[i % rooms.length], 'Demo hub'],
    codes: [`demo-0x00158d${i.toString(16).padStart(8, '0')}`],
    ids: [String(i)],
  }))
}

describe('3,000 devices', () => {
  it.each([
    'porta',
    'contatto porta stanza',
    'contato prota stnaza',
    'zzzzzzzz',
  ])('answers "%s" well inside one keystroke', (query) => {
    const items = fleet(3000)
    const once = (): number => {
      const started = performance.now()
      tolerantSearch(items, query, (item) => item)
      return performance.now() - started
    }
    once()
    const runs = Array.from({ length: 9 }, once).toSorted((a, b) => a - b)
    const median = runs[4] ?? Infinity
    process.stdout.write(`tolerant search, 3000 devices, "${query}": ${median.toFixed(1)} ms\n`)
    expect(median).toBeLessThan(150)
  })
})
