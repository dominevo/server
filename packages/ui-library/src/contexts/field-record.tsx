/**
 * The record a settings form edits, for the fields that write to their record through a capability
 * of their own instead of through the form's Save (the `image` field, planning#1259 S2.4).
 *
 * `recordId` is the record's id, or `null` while it is not saved yet: such a field has nothing to
 * key its writes by, so it draws disabled with a "save first" hint. `onChanged` is called after a
 * write that already landed, so the host can refresh the record it holds.
 */
import { createContext, useContext, type JSX, type ReactNode } from 'react'

export interface FieldRecord {
  readonly recordId: string | null
  readonly onChanged?: () => void
}

const NO_RECORD: FieldRecord = { recordId: null }

const FieldRecordContext = createContext<FieldRecord>(NO_RECORD)

export function FieldRecordProvider({
  recordId,
  onChanged,
  children,
}: FieldRecord & { readonly children: ReactNode }): JSX.Element {
  const value: FieldRecord = onChanged === undefined ? { recordId } : { recordId, onChanged }
  return <FieldRecordContext.Provider value={value}>{children}</FieldRecordContext.Provider>
}

export function useFieldRecord(): FieldRecord {
  return useContext(FieldRecordContext)
}
