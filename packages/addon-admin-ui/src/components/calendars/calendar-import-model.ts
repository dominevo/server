/**
 * The pure half of "import a CSV or Excel file as a calendar": which file kinds are accepted, how
 * an Excel sheet becomes the table of strings `parseCalendarTable` reads, and what the preview
 * shows. The browser reads the file (`calendar-import-file.ts`); nothing here touches it.
 */
import {
  type CalendarTableError,
  IMPORTED_CALENDAR_MAX_ROWS,
  type ImportedCalendarRow,
  parseCalendarTable,
} from '@dominevo/types'

/** How many rows the preview lists. */
export const PREVIEW_ROW_COUNT = 10

export type CalendarFileKind = 'csv' | 'xlsx' | 'xls' | 'other'

/** The kind of a file, by its extension. `.xls` is named apart so it can be refused with a reason. */
export function calendarFileKind(fileName: string): CalendarFileKind {
  const dot = fileName.lastIndexOf('.')
  const extension = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase()
  if (extension === 'csv') return 'csv'
  if (extension === 'xlsx') return 'xlsx'
  if (extension === 'xls') return 'xls'
  return 'other'
}

/** A cell as the Excel reader returns it. */
export type SheetCell = string | number | boolean | Date | null | undefined

function two(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * One cell as text. The reader returns date cells as UTC dates: a time-of-day cell lands in the
 * Excel epoch (before 1971) and becomes `HH:MM`, anything later is a calendar date `YYYY-MM-DD`.
 */
export function sheetCellText(cell: SheetCell): string {
  if (cell === null || cell === undefined) return ''
  if (cell instanceof Date) {
    if (Number.isNaN(cell.getTime())) return ''
    if (cell.getUTCFullYear() < 1971) {
      return `${two(cell.getUTCHours())}:${two(cell.getUTCMinutes())}`
    }
    return `${String(cell.getUTCFullYear()).padStart(4, '0')}-${two(cell.getUTCMonth() + 1)}-${two(cell.getUTCDate())}`
  }
  return String(cell)
}

/** The rows of an Excel sheet as the table `parseCalendarTable` takes. */
export function sheetTable(rows: readonly (readonly SheetCell[])[]): string[][] {
  return rows.map((row) => row.map(sheetCellText))
}

export type DiscardOutcome = 'none' | 'deleted' | 'kept'

/**
 * The dialog is closed after a calendar was created but its events never landed: remove the empty
 * calendar. `kept` means it could not be removed and the operator has to be told it exists.
 */
export async function discardCreatedCalendar(
  createdId: string | null,
  deleteInstance: (id: string) => Promise<void>,
): Promise<DiscardOutcome> {
  if (createdId === null) return 'none'
  try {
    await deleteInstance(createdId)
    return 'deleted'
  } catch {
    return 'kept'
  }
}

export interface CalendarImportPreview {
  readonly rows: readonly ImportedCalendarRow[]
  /** The first {@link PREVIEW_ROW_COUNT} rows. */
  readonly sample: readonly ImportedCalendarRow[]
  readonly errors: readonly CalendarTableError[]
  /** More rows than one import takes: nothing is sent. */
  readonly overLimit: boolean
  /** Rows exist and fit: the Import button may act. */
  readonly importable: boolean
}

export function previewCalendarTable(table: readonly (readonly string[])[]): CalendarImportPreview {
  const parsed = parseCalendarTable(table)
  const overLimit = parsed.rows.length > IMPORTED_CALENDAR_MAX_ROWS
  return {
    rows: parsed.rows,
    sample: parsed.rows.slice(0, PREVIEW_ROW_COUNT),
    errors: parsed.errors,
    overLimit,
    importable: parsed.rows.length > 0 && !overLimit,
  }
}
