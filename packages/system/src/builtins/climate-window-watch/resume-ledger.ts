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

/** A mode a climate can be resumed into: any but `off`. */
export const ResumeModeSchema = HvacModeSchema.exclude(['off'])

export interface ResumeEntry {
  readonly mode: HvacMode
  readonly createdAt: number
}

/** The persisted shape of an entry; anything else reads as no entry. */
export function resumeFromStore(raw: unknown): ResumeEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const mode = ResumeModeSchema.safeParse(Reflect.get(raw, 'mode'))
  const createdAt = Reflect.get(raw, 'createdAt')
  return mode.success && typeof createdAt === 'number' ? { mode: mode.data, createdAt } : null
}
