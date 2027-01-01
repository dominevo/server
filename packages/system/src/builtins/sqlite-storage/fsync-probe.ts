/**
 * How long the disk takes to make ONE small write durable, measured right
 * after a checkpoint that held the worker.
 *
 * SQLite's own fsyncs happen inside `PRAGMA wal_checkpoint` and cannot be
 * timed apart from the page copies around them, and a SQLite file is never
 * opened another way than through its connection (D679). So this is a PROBE,
 * and the line names it as one: a file of its own, in the same directory and
 * therefore on the same device, written and fsynced once. A slow pass with a
 * slow probe is the disk; a slow pass with a fast probe is the amount of work.
 *
 * It runs on the checkpoint worker, only after a slow pass, and never throws.
 */
import fs from 'node:fs'
import path from 'node:path'

/** The probe's own file. A dot-file: nothing lists it, nothing backs it up. */
export const FSYNC_PROBE_FILE = '.fsync-probe'

const PROBE_BYTES = Buffer.alloc(4096, 0)

/** Milliseconds one write + fsync took in `directory`, or `null` when it could not be measured. */
export function probeFsyncMs(directory: string): number | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(path.join(directory, FSYNC_PROBE_FILE), 'w')
    fs.writeSync(fd, PROBE_BYTES, 0, PROBE_BYTES.length, 0)
    const started = performance.now()
    fs.fsyncSync(fd)
    return Math.round(performance.now() - started)
  } catch {
    // A measurement that failed is null, never 0 (D393). The caller's line says so.
    return null
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // Nothing to do: the probe is best-effort and holds no lock worth keeping.
      }
    }
  }
}
