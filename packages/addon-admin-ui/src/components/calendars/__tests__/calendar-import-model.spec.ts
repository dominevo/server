import { parseCsvText } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  calendarFileKind,
  discardCreatedCalendar,
  PREVIEW_ROW_COUNT,
  previewCalendarTable,
  sheetCellText,
  sheetTable,
} from '../calendar-import-model'

describe('calendarFileKind', () => {
  it('accepts csv and xlsx by extension, any case, and names xls apart', () => {
    expect(calendarFileKind('rifiuti.CSV')).toBe('csv')
    expect(calendarFileKind('a.b.xlsx')).toBe('xlsx')
    expect(calendarFileKind('old.xls')).toBe('xls')
    expect(calendarFileKind('notes.txt')).toBe('other')
    expect(calendarFileKind('noextension')).toBe('other')
  })
})

describe('sheetTable', () => {
  it('turns date cells into dates, time-of-day cells into HH:MM and the rest into text', () => {
    const table = sheetTable([
      ['Data', 'Ora', 'Titolo', 'N'],
      [new Date(Date.UTC(2027, 0, 5)), new Date(Date.UTC(1899, 11, 30, 8, 30)), 'Carta', 3],
      [null, undefined, true, new Date('invalid')],
    ])
    expect(table[1]).toEqual(['2027-01-05', '08:30', 'Carta', '3'])
    expect(table[2]).toEqual(['', '', 'true', ''])
    expect(sheetCellText(new Date(Date.UTC(2027, 11, 31)))).toBe('2027-12-31')
  })

  it('feeds the calendar parser the same rows as the equivalent csv', () => {
    const fromSheet = previewCalendarTable(
      sheetTable([
        ['Data', 'Titolo'],
        [new Date(Date.UTC(2027, 0, 5)), 'Carta'],
      ]),
    )
    const fromCsv = previewCalendarTable(parseCsvText('Data,Titolo\n2027-01-05,Carta\n'))
    expect(fromSheet.rows).toEqual(fromCsv.rows)
    expect(fromSheet.rows).toEqual([{ date: '2027-01-05', title: 'Carta' }])
  })
})

describe('discardCreatedCalendar (create, import fails, dialog closed)', () => {
  it('deletes the calendar that was created', async () => {
    const deleted: string[] = []
    const outcome = await discardCreatedCalendar('imp_1', async (id) => {
      deleted.push(id)
    })
    expect(outcome).toBe('deleted')
    expect(deleted).toEqual(['imp_1'])
  })

  it('does nothing when no calendar was created', async () => {
    const outcome = await discardCreatedCalendar(null, async () => {
      throw new Error('must not be called')
    })
    expect(outcome).toBe('none')
  })

  it('reports kept when the delete is refused', async () => {
    const outcome = await discardCreatedCalendar('imp_1', async () => {
      throw new Error('refused')
    })
    expect(outcome).toBe('kept')
  })
})

describe('previewCalendarTable', () => {
  it('lists the first rows only, keeps every row for the import and reports bad lines with their number', () => {
    const lines = ['date,title']
    for (let i = 1; i <= 12; i += 1) lines.push(`2027-01-${String(i).padStart(2, '0')},Event ${i}`)
    lines.push('not-a-date,Broken')
    const preview = previewCalendarTable(parseCsvText(lines.join('\n')))
    expect(preview.rows).toHaveLength(12)
    expect(preview.sample).toHaveLength(PREVIEW_ROW_COUNT)
    expect(preview.errors).toHaveLength(1)
    expect(preview.errors[0]?.line).toBe(14)
    expect(preview.importable).toBe(true)
  })

  it('is not importable when nothing parsed or the header lacks a required column', () => {
    const noColumns = previewCalendarTable(parseCsvText('foo,bar\n1,2\n'))
    expect(noColumns.importable).toBe(false)
    expect(noColumns.errors.length).toBeGreaterThan(0)
    expect(previewCalendarTable([]).importable).toBe(false)
  })

  it('refuses a table over the row limit', () => {
    const lines = ['date,title']
    for (let i = 0; i < 5001; i += 1) lines.push(`2027-01-01,E${i}`)
    const preview = previewCalendarTable(parseCsvText(lines.join('\n')))
    expect(preview.overLimit).toBe(true)
    expect(preview.importable).toBe(false)
  })
})
