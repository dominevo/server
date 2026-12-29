/**
 * Whether a model runs on a node. One rule, read by the hub for the catalogue and by the node before
 * it fetches anything.
 *
 * An unknown never refuses. No built-in build has a measured memory figure today, so memory is
 * judged on what is certain: files larger than the memory available now cannot be loaded.
 */
import type { AiBuildFit, AiFitUnknown, AiNodeFacts, ManagedModelBuild } from '@dominevo/types'
import type { ModelPlan, PlannedFile } from './model-plan.js'

const sumOf = (files: readonly Pick<PlannedFile, 'sizeBytes'>[]): number =>
  files.reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0)

interface SizeNeed {
  readonly fileBytes: number
  /** What still has to be fetched. */
  readonly missingBytes: number
  readonly minRamBytes?: number | undefined
}

function sizeFit(need: SizeNeed, facts: AiNodeFacts): AiBuildFit {
  const { availableRamBytes, freeDiskBytes } = facts
  const unknown: AiFitUnknown[] = []
  if (need.minRamBytes === undefined) unknown.push('memory-needed')
  if (availableRamBytes === null) unknown.push('memory-available')
  if (freeDiskBytes === null) unknown.push('disk-free')

  const ram = need.minRamBytes ?? need.fileBytes
  if (availableRamBytes !== null && ram > availableRamBytes) {
    return { fits: false, reason: 'memory', needBytes: ram, haveBytes: availableRamBytes }
  }
  if (freeDiskBytes !== null && need.missingBytes > freeDiskBytes) {
    return {
      fits: false,
      reason: 'disk',
      needBytes: need.missingBytes,
      haveBytes: freeDiskBytes,
    }
  }
  return { fits: true, unknown }
}

/** `missing`: the files of the build that are not on the node yet. */
export function buildFit(
  build: ManagedModelBuild,
  facts: AiNodeFacts,
  missing: readonly Pick<PlannedFile, 'sizeBytes'>[] = build.files,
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
  return sizeFit(
    {
      fileBytes: sumOf(build.files),
      missingBytes: sumOf(missing),
      minRamBytes: build.minRamBytes,
    },
    facts,
  )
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
    return sizeFit({ fileBytes: sumOf(plan.files), missingBytes: sumOf(missing) }, facts)
  }
  const fits = plan.model.builds.map((build) => buildFit(build, facts, missing))
  return (
    fits.find((fit) => fit.fits) ??
    fits.find((fit) => !fit.fits && fit.reason !== 'platform') ??
    fits[0] ?? { fits: false, reason: 'engine' }
  )
}
