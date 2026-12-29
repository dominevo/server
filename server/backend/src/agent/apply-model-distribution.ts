import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * Agent-side model distribution (P2): pull a staged model tarball from the hub
 * and put its files into this node's modelsDir. It is unpacked in a folder of its
 * own beside them and each file is renamed into place once all are whole, so a
 * model never has its name while half of it is written. Factored behind a seam so
 * the fetch and extract effects are injectable in tests.
 */

/** The folder a relay unpacks into, inside modelsDir so the rename stays on one disk. */
const STAGING_PREFIX = '.relay-'
/** The archive an older agent left when it was cut off while unpacking. */
const FORMER_ARCHIVE_PREFIX = '.dist-'

/** The staging folders in use: two models may be on their way at the same time. */
const inUse = new Set<string>()

export interface DistributeModelParams {
  readonly modelId: string
  readonly format: string
  readonly source: {
    readonly url: string
    readonly token: string
    readonly sha256: string
    readonly bytes: number
  }
}

export interface ModelDistributionSeam {
  readonly modelsDir: string
  /** Pull + verify (bytes + sha256) the staged tgz. */
  fetchBundle(source: DistributeModelParams['source']): Promise<Buffer>
  /** Untar the gzip buffer into destDir. */
  extract(tgz: Buffer, destDir: string): Promise<void>
}

export interface DistributeModelResult {
  readonly success: true
  readonly modelId: string
  readonly format: string
  readonly path: string
}

export async function applyModelDistribution(
  seam: ModelDistributionSeam,
  params: DistributeModelParams,
): Promise<DistributeModelResult> {
  const { modelsDir } = seam
  const buffer = await seam.fetchBundle(params.source)
  fs.mkdirSync(modelsDir, { recursive: true })
  removeLeftovers(modelsDir)
  const staging = fs.mkdtempSync(path.join(modelsDir, STAGING_PREFIX))
  inUse.add(staging)
  try {
    await seam.extract(buffer, staging)
    for (const name of fs.readdirSync(staging)) {
      moveInto(path.join(staging, name), path.join(modelsDir, name))
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
    inUse.delete(staging)
  }
  return { success: true, modelId: params.modelId, format: params.format, path: modelsDir }
}

/** A file is replaced by the rename itself; a folder that is not empty has to go first. */
function moveInto(from: string, to: string): void {
  if (fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()) {
    fs.rmSync(to, { recursive: true, force: true })
  }
  fs.renameSync(from, to)
}

/** What a relay that was cut off (a crash, a restart) left on the disk. */
function removeLeftovers(modelsDir: string): void {
  for (const name of fs.readdirSync(modelsDir)) {
    if (!name.startsWith(STAGING_PREFIX) && !name.startsWith(FORMER_ARCHIVE_PREFIX)) continue
    const leftover = path.join(modelsDir, name)
    if (!inUse.has(leftover)) fs.rmSync(leftover, { recursive: true, force: true })
  }
}
