/**
 * Available RAM as the model picker may count on it.
 *
 * The probe measures what the MACHINE could hand out (`MemAvailable`, or the
 * platform's equivalent). In a container with a memory limit that figure can be
 * larger than everything the process is allowed to use, and the picker budgets
 * a quarter of it for a model: the measurement is capped at the usable memory
 * (`readUsableMemory`). It is a ceiling, not a reading of what the container
 * has left — memory other processes in the container already hold is not
 * subtracted.
 */
import type { UsableMemory } from '@dominevo/types/node'

const BYTES_PER_MB = 1024 * 1024

export function availableRamWithinLimitMb(measuredMb: number, memory: UsableMemory): number {
  return Math.min(measuredMb, Math.round(memory.usableBytes / BYTES_PER_MB))
}
