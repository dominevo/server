import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { AddonSwapRestoreFailedError, swapAddonDir } from '@dominevo/server/system'

/**
 * Inputs for {@link applyDeployedBundle}.
 *
 * `extract` is injected (rather than hard-wiring `tar`) so the swap logic is
 * unit-testable without a real tarball and so the caller controls the extractor
 * (the `$agent.deploy` handler wires the async `execFile tar --strip-components=1`
 * it already uses).
 */
export interface ApplyDeployedBundleInput {
  /** Directory holding installed addon package dirs (`<addonsDir>/<addonId>`). */
  readonly addonsDir: string
  /** On-disk dir name for this package (the `$agent.deploy` `addonId` param). */
  readonly addonId: string
  /** The `.tgz` bytes to extract. */
  readonly bundle: Buffer
  /** Extract `tgz` into `destDir` (stripping the npm `package/` prefix). */
  readonly extract: (tgz: Buffer, destDir: string) => Promise<void>
  readonly logger: IScopedLogger
}

/** Recursively remove a path, ignoring a missing target. */
function rmrf(target: string): void {
  fs.rmSync(target, { recursive: true, force: true })
}

/**
 * Atomically install a deployed addon bundle into `<addonsDir>/<addonId>`.
 *
 * Unlike the old `$agent.deploy` body (`rm` the live dir, THEN untar into it),
 * this never leaves the live dir missing: extraction happens in a sibling temp
 * dir first, the live dir is swapped in by rename, and any failure restores the
 * previous copy. A killed/timed-out extract (the non-atomic-deploy hazard that
 * a contaminated propagation test hit) leaves the old version fully intact.
 *
 * No `AddonInstaller` manifest dependency — works for any deployed addon,
 * including ones never tracked in the agent's install manifest.
 *
 * @returns the live addon directory path (`<addonsDir>/<addonId>`).
 */
export async function applyDeployedBundle(
  input: ApplyDeployedBundleInput,
): Promise<{ addonDir: string }> {
  const { addonsDir, addonId, bundle, extract, logger } = input

  fs.mkdirSync(addonsDir, { recursive: true })
  const liveDir = path.join(addonsDir, addonId)
  // Place the temp + backup dirs as SIBLINGS of the live dir (same parent →
  // same filesystem). Deriving them from the live dir's parent
  // and basename keeps a scoped `addonId` like "@dominevo/addon-pipeline" — whose
  // slash would otherwise turn `.<addonId>.next` into a nested path — correct.
  const liveParent = path.dirname(liveDir)
  const liveBase = path.basename(liveDir)
  fs.mkdirSync(liveParent, { recursive: true })
  const token = randomBytes(6).toString('hex')
  const nextDir = path.join(liveParent, `.${liveBase}.next.${token}`)
  const backupDir = path.join(liveParent, `.${liveBase}.backup.${token}`)

  // 1. Extract into a temp dir. If extraction throws (e.g. a killed untar),
  //    drop the temp dir and rethrow — the live dir is never touched.
  fs.mkdirSync(nextDir, { recursive: true })
  try {
    await extract(bundle, nextDir)
  } catch (err) {
    rmrf(nextDir)
    throw err
  }

  // 2. Swap: two renames, the old copy kept aside until the new one is in place.
  //    A failed swap puts the old copy back; a process killed between the two
  //    renames is repaired at the next boot (`recoverInterruptedSwaps`).
  try {
    swapAddonDir({
      liveDir,
      stagedDir: nextDir,
      asideDir: backupDir,
      journalDir: path.join(addonsDir, '.swaps'),
    })
  } catch (swapErr) {
    const error = swapErr instanceof Error ? swapErr.message : String(swapErr)
    if (swapErr instanceof AddonSwapRestoreFailedError) {
      // The folder may be missing or half-replaced: the journal stays and the next boot, or a manual restore, repairs it.
      logger.error(
        `agent deploy swap: swap of "${addonId}" failed and the previous copy could not be put back - the next boot or a manual restore recovers it`,
        { meta: { error } },
      )
    } else {
      logger.error(`agent deploy swap: swap of "${addonId}" failed - the previous copy is kept`, {
        meta: { error },
      })
      rmrf(nextDir)
    }
    throw swapErr
  }

  // 3. Success - drop the backup.
  rmrf(backupDir)
  return { addonDir: liveDir }
}
