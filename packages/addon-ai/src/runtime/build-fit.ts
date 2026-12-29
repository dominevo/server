/**
 * Whether a model runs on a node. One rule, read by the hub for the catalogue and by the node before
 * it fetches anything.
 *
 * An unknown never refuses. No built-in build has a measured memory figure today, so memory is
 * judged on what is certain: files larger than the memory available now cannot be loaded.
 */
import type { AiBuildFit, AiFitUnknown, AiNodeFacts, ManagedModelBuild } from '@dominevo/types'
import type { ModelPlan, PlannedFile } from './model-plan.js'

/** What a download leaves free on the volume: this much, or this share of it when that is more. */
export const MIN_FREE_DISK_BYTES = 5 * 1024 ** 3
export const MIN_FREE_DISK_SHARE = 0.05

/** `null` = the size of the volume is not known. */
export function keepFreeOf(totalDiskBytes: number | null): number {
  return Math.max(MIN_FREE_DISK_BYTES, Math.ceil((totalDiskBytes ?? 0) * MIN_FREE_DISK_SHARE))
}

type SizedFile = Pick<PlannedFile, 'filename' | 'sizeBytes'>

const sumOf = (files: readonly SizedFile[]): number =>
  files.reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0)

interface SizeNeed {
  /** The weights first. */
  readonly files: readonly SizedFile[]
  readonly missing: readonly SizedFile[]
  readonly minRamBytes?: number | undefined
}

/** Only what is missing is judged: a model that is on the node stays usable however full it gets. */
function sizeFit({ files, missing, minRamBytes }: SizeNeed, facts: AiNodeFacts): AiBuildFit {
  const { availableRamBytes, freeDiskBytes } = facts
  const unknown: AiFitUnknown[] = []
  if (minRamBytes === undefined) unknown.push('memory-needed')
  if (availableRamBytes === null) unknown.push('memory-available')
  if (freeDiskBytes === null) unknown.push('disk-free')

  const weightsMissing = missing.some(({ filename }) => filename === files[0]?.filename)
  const ram = minRamBytes ?? sumOf(files)
  if (weightsMissing && availableRamBytes !== null && ram > availableRamBytes) {
    return { fits: false, reason: 'memory', needBytes: ram, haveBytes: availableRamBytes }
  }
  const missingBytes = sumOf(missing)
  const keepFreeBytes = keepFreeOf(facts.totalDiskBytes)
  if (
    missing.length > 0 &&
    freeDiskBytes !== null &&
    missingBytes + keepFreeBytes > freeDiskBytes
  ) {
    return {
      fits: false,
      reason: 'disk',
      needBytes: missingBytes,
      keepFreeBytes,
      haveBytes: freeDiskBytes,
    }
  }
  return { fits: true, unknown }
}

/** `missing`: the files of the build that are not on the node yet. */
export function buildFit(
  build: ManagedModelBuild,
  facts: AiNodeFacts,
  missing: readonly SizedFile[] = build.files,
): AiBuildFit {
  const source = facts.engines.find(({ engine }) => engine === build.engine)?.source
  // An engine the machine brought itself runs the files wherever they were published for.
  if (source !== 'system') {
    if (build.platform !== `${facts.platform}/${facts.arch}`) {
      return { fits: false, reason: 'platform' }
    }
    if (source === undefined) return { fits: false, reason: 'engine' }
    if (!facts.accelerators.includes(build.accelerator)) {
      return { fits: false, reason: 'accelerator' }
    }
  }
  return sizeFit({ files: build.files, missing, minRamBytes: build.minRamBytes }, facts)
}

/** The build a node would run, else the reason of the one closest to it. */
export function planFit(
  plan: ModelPlan,
  facts: AiNodeFacts,
  missing: readonly PlannedFile[],
): AiBuildFit {
  if (plan.model === undefined) {
    if (!facts.engines.some(({ engine }) => engine === plan.engine)) {
      return { fits: false, reason: 'engine' }
    }
    return sizeFit({ files: plan.files, missing }, facts)
  }
  const fits = plan.model.builds.map((build) => buildFit(build, facts, missing))
  return (
    fits.find((fit) => fit.fits) ??
    fits.find((fit) => !fit.fits && fit.reason !== 'platform') ??
    fits[0] ?? { fits: false, reason: 'engine' }
  )
}
