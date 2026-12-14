/**
 * device-state-model — the State tab's sections, pure: one per capability slice of the device's state
 * snapshot, its plain fields as rows and whatever is structured kept whole for a code block.
 */
import type { StateSnapshot } from './detail-schemas.js'

export interface StateField {
  readonly key: string
  /** `null`: the slice holds the field with no value. */
  readonly value: string | number | null
}
export interface StateSection {
  readonly cap: string
  readonly fields: readonly StateField[]
  /** The fields that are objects or lists, as they are; `null` when there are none. */
  readonly structured: Readonly<Record<string, unknown>> | null
}

function plainValue(value: unknown): string | number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return String(value)
  return undefined
}

/** The slices by capability name; an empty slice is still a section (the capability has no state yet). */
export function stateSections(snapshot: StateSnapshot): readonly StateSection[] {
  return Object.keys(snapshot)
    .sort()
    .map((cap) => {
      const slice = snapshot[cap] ?? {}
      const fields: StateField[] = []
      const structured: Record<string, unknown> = {}
      for (const key of Object.keys(slice).sort()) {
        const plain = plainValue(slice[key])
        if (plain === undefined) structured[key] = slice[key]
        else fields.push({ key, value: plain })
      }
      return {
        cap,
        fields,
        structured: Object.keys(structured).length === 0 ? null : structured,
      }
    })
}
