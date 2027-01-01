import { statfs } from 'node:fs/promises'

/** Everything this addon may have on the disk at once. */
export const DISK_LIMIT_BYTES = 5 * 1024 ** 3
/** The part of the disk that stays free, whoever filled the rest. */
export const DISK_FREE_FLOOR = 0.1

export interface DiskSpace {
  readonly freeBytes: number
  readonly totalBytes: number
}

/** `null`: the reading failed. That is neither "full" nor "enough". */
export async function readDiskSpace(dir: string): Promise<DiskSpace | null> {
  try {
    const stats = await statfs(dir)
    const totalBytes = stats.blocks * stats.bsize
    return totalBytes > 0 ? { freeBytes: stats.bavail * stats.bsize, totalBytes } : null
  } catch {
    return null
  }
}

export interface DiskQuestion {
  /** What the open streams have written and still hold. */
  readonly usedBytes: number
  /** What the new stream will hold at once. */
  readonly expectedBytes: number
  readonly space: DiskSpace | null
}

export type DiskRefusal = 'disk-full' | 'disk-unknown'

export function diskRefusalOf(
  question: DiskQuestion,
  limitBytes: number = DISK_LIMIT_BYTES,
): DiskRefusal | null {
  const { usedBytes, expectedBytes, space } = question
  if (usedBytes + expectedBytes > limitBytes) return 'disk-full'
  if (space === null) return 'disk-unknown'
  return space.freeBytes - expectedBytes < space.totalBytes * DISK_FREE_FLOOR ? 'disk-full' : null
}
