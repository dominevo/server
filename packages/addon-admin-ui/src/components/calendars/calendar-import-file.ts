/**
 * Reads the file an operator picked for a calendar import into a table of strings, in the browser:
 * the bytes never leave it, only the parsed rows go to `importCalendarEvents`. CSV goes through
 * `parseCsvText`; `.xlsx` through `read-excel-file` (loaded on demand, it is only needed here).
 */
import { parseCsvText } from '@dominevo/types'
import { calendarFileKind, type SheetCell, sheetTable } from './calendar-import-model'

export type CalendarFileRead =
  | { readonly ok: true; readonly table: string[][] }
  | { readonly ok: false; readonly reason: 'xls' | 'unsupported' | 'unreadable' }

export async function readCalendarFile(file: File): Promise<CalendarFileRead> {
  const kind = calendarFileKind(file.name)
  if (kind === 'xls') return { ok: false, reason: 'xls' }
  if (kind === 'other') return { ok: false, reason: 'unsupported' }
  try {
    if (kind === 'csv') return { ok: true, table: parseCsvText(await file.text()) }
    const { readSheet } = await import('read-excel-file/browser')
    const rows: readonly (readonly SheetCell[])[] = await readSheet(file)
    return { ok: true, table: sheetTable(rows) }
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
}
