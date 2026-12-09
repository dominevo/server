/**
 * The text of a plain column in the viewer's wide (columns) layout. The kit draws a column's `cell`, else
 * its `text`, else `value`, else an EMPTY cell — and it reads the display `columns` the tab passes to
 * `DataList`, never the headless table definition. So every plain display column takes its text from the
 * definition's column of the same id, the one place that says what the column shows.
 */
import type { TableDefinition } from '@dominevo/ui-library/headless'

export function definitionText<Row>(
  definition: TableDefinition<Row>,
  columnId: string,
): (row: Row) => string | null {
  const column = definition.columns.find((c) => c.id === columnId)
  return (row) => {
    if (column === undefined) return null
    if (column.text !== undefined) return column.text(row)
    const value = column.value?.(row)
    return value === null || value === undefined ? null : String(value)
  }
}
