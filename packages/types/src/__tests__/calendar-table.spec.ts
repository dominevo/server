import { describe, expect, it } from 'vitest'
import { parseCalendarTable, parseCsvText } from '../capabilities/calendar-table.js'

describe('parseCsvText', () => {
  it('reads comma and semicolon files into the same table', () => {
    const expected = [
      ['data', 'titolo'],
      ['2026-12-07', 'Plastica'],
    ]
    expect(parseCsvText('data,titolo\n2026-12-07,Plastica\n')).toEqual(expected)
    expect(parseCsvText('data;titolo\r\n2026-12-07;Plastica')).toEqual(expected)
  })

  it('strips a BOM and honours RFC 4180 quotes', () => {
    const table = parseCsvText('﻿data,titolo,note\n2026-12-07,"a, b","say ""hi""\nline2"\n')
    expect(table[0]).toEqual(['data', 'titolo', 'note'])
    expect(table[1]).toEqual(['2026-12-07', 'a, b', 'say "hi"\nline2'])
  })

  it('does not count a semicolon inside quotes as the delimiter', () => {
    expect(parseCsvText('a,"b;c;d"\n1,2')).toEqual([
      ['a', 'b;c;d'],
      ['1', '2'],
    ])
  })
})

describe('parseCalendarTable', () => {
  it('maps Italian headers, accents and case, and normalises every date form', () => {
    const { rows, errors } = parseCalendarTable([
      ['DATA', 'Titolo', 'Ora', 'Ora Fine', 'Descrizione', 'Luogo'],
      ['2026-12-07', 'A', '08:30', '9.15', 'n', 'via X'],
      ['07/12/2026', 'B', '', '', '', ''],
      ['8-12-2026', 'C', '', '', '', ''],
      ['09.12.26', 'D', '', '', '', ''],
    ])
    expect(errors).toEqual([])
    expect(rows).toEqual([
      {
        date: '2026-12-07',
        title: 'A',
        time: '08:30',
        endTime: '09:15',
        description: 'n',
        location: 'via X',
      },
      { date: '2026-12-07', title: 'B' },
      { date: '2026-12-08', title: 'C' },
      { date: '2026-12-09', title: 'D' },
    ])
  })

  it('accepts the synonym headers', () => {
    const { rows } = parseCalendarTable([
      ['Giorno', 'Rifiuto', 'Inizio', 'Fine', 'Note', 'Indirizzo'],
      ['2026-01-02', 'Vetro', '07:00', '08:00', '', ''],
    ])
    expect(rows[0]).toMatchObject({ title: 'Vetro', time: '07:00', endTime: '08:00' })
  })

  it('reports bad lines with their line number, keeps the good ones, skips empty lines', () => {
    const { rows, errors } = parseCalendarTable([
      ['date', 'title', 'time'],
      ['2026-12-07', 'ok', ''],
      ['', '', ''],
      ['2026-02-31', 'impossible', ''],
      ['nonsense', 'x', ''],
      ['2026-12-08', '', ''],
      ['2026-12-09', 'late', '25:00'],
    ])
    expect(rows).toHaveLength(1)
    expect(errors.map((e) => e.line)).toEqual([4, 5, 6, 7])
    expect(errors[0]?.reason).toContain('invalid date')
    expect(errors[2]?.reason).toContain('title')
    expect(errors[3]?.reason).toContain('time')
  })

  it('refuses a table without a date or title column, naming the header line', () => {
    const { rows, errors } = parseCalendarTable([[''], ['foo', 'bar'], ['1', '2']])
    expect(rows).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0]?.line).toBe(2)
  })
})

describe('parseCalendarTable — cell length bounds', () => {
  it('rejects an absurd title, description or location with a line-numbered reason', () => {
    const { rows, errors } = parseCalendarTable([
      ['data', 'titolo', 'note', 'luogo'],
      ['2026-12-07', 'x'.repeat(201), '', ''],
      ['2026-12-08', 'ok', 'y'.repeat(1001), ''],
      ['2026-12-09', 'ok', '', 'z'.repeat(1001)],
      ['2026-12-10', 'fine', 'note', 'here'],
    ])
    expect(rows.map((r) => r.title)).toEqual(['fine'])
    expect(errors.map((e) => e.line)).toEqual([2, 3, 4])
    expect(errors[0]?.reason).toMatch(/title.*200/)
    expect(errors[1]?.reason).toMatch(/description.*1000/)
    expect(errors[2]?.reason).toMatch(/location.*1000/)
  })
})
