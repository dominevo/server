/**
 * The extra headers of a provider, as the dialog holds them while it is open (planning#1530).
 *
 * A stored value belongs to the header NAME it was saved under: the hub matches a "keep" by name
 * and never returns a value. So the dialog has to know, for each row, which stored header it
 * was opened as. Each such row carries that in a field of its own (`STORED_KEY`), which exists
 * only in the dialog: the form keeps it through every edit of the row, a row the operator adds
 * never has it, and `headersForSave` takes it off before anything is sent.
 *
 * From it, at every change:
 *
 *  - a row renamed away from its stored name no longer shows a value as set (the hub would
 *    refuse to keep a value under a name that has none) and gets it back, untouched, when the
 *    name returns;
 *  - a row that needs a value and has none is named, and the dialog does not save.
 *
 * The second point is the ONLY guard for one case: a stored header removed and added back under
 * the same name with no value. On the wire that row is exactly "this header, value unchanged"
 * (an empty value keeps the stored one), so the hub would silently keep the old secret under a
 * header the operator just created. The hub cannot tell the two apart; the dialog can, because
 * the new row has no `STORED_KEY`.
 */
import { asJsonObject, isSecretFieldView, type SecretFieldView } from '@dominevo/types'
import { REDACTED_MARKER } from './ai-page.helpers'

/** "A value is stored": the secret field draws it as set and hands it back when left alone. */
const STORED_VALUE: SecretFieldView = { $secret: null, v: 1, set: true }

/** The dialog-only field of a row: the stored header it was opened as. Never sent. */
const STORED_KEY = 'storedHeader'

interface StoredHeader {
  readonly name: string
  /** `false` = the header is stored with an empty value. */
  readonly set: boolean
}

type Row = Readonly<Record<string, unknown>>

function rowsOf(value: unknown): readonly Row[] | null {
  if (!Array.isArray(value)) return null
  return value.map((row: unknown) => asJsonObject(row) ?? {})
}

function storedOf(row: Row): StoredHeader | null {
  const stored = asJsonObject(row[STORED_KEY])
  const name = stored?.['name']
  return typeof name === 'string' ? { name, set: stored?.['set'] === true } : null
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === ''
}

/** The stored value is this row's: it was opened as that header and still has its name. */
function holdsStored(row: Row): boolean {
  return storedOf(row)?.name === row['name']
}

/** Header rows as the wire reads them, for the form: each remembers the header it is stored as. */
export function headerRowsForForm(rows: unknown): unknown {
  const list = rowsOf(rows)
  if (list === null) return rows
  return list.map((row) => {
    const name = row['name']
    if (typeof name !== 'string') return row
    const set = row['value'] === REDACTED_MARKER
    return {
      ...row,
      ...(set ? { value: STORED_VALUE } : {}),
      [STORED_KEY]: { name, set },
    }
  })
}

/** The rows after an edit: a stored value shows as set only under the name it was saved under. */
export function followHeaderNames(rows: unknown): unknown {
  const list = rowsOf(rows)
  if (list === null) return rows
  return list.map((row) => {
    const stored = storedOf(row)
    if (stored === null || !stored.set) return row
    const value = row['value']
    if (!holdsStored(row)) return isSecretFieldView(value) ? { ...row, value: null } : row
    return isBlank(value) ? { ...row, value: STORED_VALUE } : row
  })
}

/**
 * The names of the headers a value must be typed for before the dialog saves: a renamed header,
 * and a new one that has the name of a stored header (see the file header: that one the hub
 * cannot refuse). `storedRows` is the provider's header list as it was read.
 */
export function headersNeedingValue(rows: unknown, storedRows: unknown): readonly string[] {
  const storedNames = new Set(
    (rowsOf(storedRows) ?? []).flatMap((row) =>
      typeof row['name'] === 'string' && row['value'] === REDACTED_MARKER ? [row['name']] : [],
    ),
  )
  return (rowsOf(rows) ?? []).flatMap((row) => {
    const name = row['name']
    if (typeof name !== 'string' || name.length === 0) return []
    if (!isBlank(row['value']) || holdsStored(row)) return []
    return storedOf(row)?.set === true || storedNames.has(name) ? [name] : []
  })
}

/** The rows as they are sent: without the dialog's own field. */
export function headersForSave(rows: unknown): unknown {
  const list = rowsOf(rows)
  if (list === null) return rows
  return list.map(({ [STORED_KEY]: _dialogOnly, ...row }) => row)
}
