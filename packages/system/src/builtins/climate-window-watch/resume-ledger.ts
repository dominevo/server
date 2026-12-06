/**
 * The resume ledger of the climate window watcher: one entry per climate that
 * was switched off while its open-window hold or alert was active. It records
 * the mode the climate was running in, so the watcher can put it back when every
 * linked contact is closed. It is persisted next to the hold (same per-device
 * store), so a restart neither loses a pending resume nor invents one.
 */
import { HvacModeSchema, type HvacMode } from '@dominevo/types'

/** The key of the per-device store the ledger entry lives under. */
export const RESUME_KEY = 'windowResume'

const ResumeModeSchema = HvacModeSchema.exclude(['off'])

/** A mode a climate can be resumed into: any but `off`; null otherwise. */
export function resumeModeOf(mode: unknown): HvacMode | null {
  const parsed = ResumeModeSchema.safeParse(mode)
  return parsed.success ? parsed.data : null
}

export interface ResumeEntry {
  readonly mode: HvacMode
}

/** The persisted shape of an entry; anything else reads as no entry. */
export function resumeFromStore(raw: unknown): ResumeEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const mode = resumeModeOf(Reflect.get(raw, 'mode'))
  return mode === null ? null : { mode }
}
