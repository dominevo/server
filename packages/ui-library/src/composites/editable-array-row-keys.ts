/**
 * The identity of each row of an `editable-array`, for React.
 *
 * A row has no identity of its own that is safe to use as a key: its id field can be the very
 * field the operator is typing in (a header's name), so keying by it remounts the row, and drops
 * the focus, at every keystroke. The identity is therefore kept HERE, beside the rows and never
 * in them: nothing is added to a row and what the form saves is unchanged.
 *
 * Each render the keys of the previous rows are handed on to the new ones: to the same row
 * object first (a move, a removal and an addition leave the other rows as they were), then to a
 * row with the same id value (a host that copies its rows), then to the row at the same position
 * when the count did not change (the row that was edited, a rename included). Anything else is
 * a new row.
 */
export type EditableRow = Record<string, unknown>

export interface RowKeys {
  readonly rows: readonly EditableRow[]
  /** One key per row, same order. */
  readonly keys: readonly string[]
  /** How many keys were ever minted: the next one's number. */
  readonly minted: number
}

export const NO_ROW_KEYS: RowKeys = { rows: [], keys: [], minted: 0 }

function idValueOf(row: EditableRow | undefined, idKey: string): string | null {
  const raw = row?.[idKey]
  if (typeof raw === 'string' && raw.length > 0) return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  return null
}

export function rowKeysFor(
  previous: RowKeys,
  rows: readonly EditableRow[],
  idKey: string,
): RowKeys {
  if (previous.rows === rows) return previous
  const keys: (string | undefined)[] = rows.map(() => undefined)
  const free = new Set(previous.rows.keys())
  const take = (rowIndex: number, previousIndex: number | undefined): void => {
    if (previousIndex === undefined || !free.has(previousIndex)) return
    free.delete(previousIndex)
    keys[rowIndex] = previous.keys[previousIndex]
  }
  const pending = (): number[] => rows.flatMap((_, i) => (keys[i] === undefined ? [i] : []))

  for (const i of pending()) {
    take(
      i,
      [...free].find((p) => previous.rows[p] === rows[i]),
    )
  }
  for (const i of pending()) {
    const id = idValueOf(rows[i], idKey)
    if (id === null) continue
    take(
      i,
      [...free].find((p) => idValueOf(previous.rows[p], idKey) === id),
    )
  }
  if (rows.length === previous.rows.length) for (const i of pending()) take(i, i)

  let minted = previous.minted
  const complete = keys.map((key) => {
    if (key !== undefined) return key
    minted += 1
    return `row-${String(minted)}`
  })
  return { rows, keys: complete, minted }
}
