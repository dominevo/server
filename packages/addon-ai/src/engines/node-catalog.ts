/**
 * The built-in models as they apply to one node, and which of them is recommended there.
 *
 * The recommendation is one rule: for each ability, the largest model that fits and whose files take
 * at most half of the memory available now, because the node has its own work to do. When none is
 * that small, the smallest that fits. Size stands for quality until builds are measured.
 */
import * as path from 'node:path'
import type {
  AiNodeFacts,
  AiNodeModelEntry,
  ManagedModel,
  ManagedModelBuild,
  ManagedModelFile,
} from '@dominevo/types'
import { buildFit } from '../runtime/build-fit.js'

const SHARE_OF_MEMORY = 0.5

/** A file already on the node, by name. */
export interface FileOnNode {
  readonly file: string
  readonly sizeBytes: number
}

const sizeOf = (build: ManagedModelBuild): number =>
  build.files.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0)

type FittedModel = Omit<AiNodeModelEntry, 'recommendedFor'>

/** The model to recommend for one ability; `null` = none fits. */
export function recommendedModel(
  models: readonly FittedModel[],
  ability: string,
  facts: AiNodeFacts,
): string | null {
  const fitting = models
    .filter(({ abilities }) => abilities.includes(ability))
    .flatMap(({ id, builds }) => {
      const build = builds.find(({ fit }) => fit.fits)
      return build === undefined ? [] : [{ id, bytes: sizeOf(build) }]
    })
    .sort((a, b) => a.bytes - b.bytes)
  const room = (facts.availableRamBytes ?? 0) * SHARE_OF_MEMORY
  return (fitting.findLast(({ bytes }) => bytes <= room) ?? fitting[0])?.id ?? null
}

export function catalogOfNode(
  catalog: readonly ManagedModel[],
  facts: AiNodeFacts,
  installed: readonly FileOnNode[],
  runningModelId?: string,
): AiNodeModelEntry[] {
  const present = new Map(installed.map(({ file, sizeBytes }) => [file, sizeBytes]))
  // Under the name it was published with too: the node renames such a file when it next looks at it.
  const isHere = ({ filename, url, sizeBytes }: ManagedModelFile): boolean =>
    [filename, path.basename(url)].some((name) => present.get(name) === sizeBytes)
  const models = catalog.map((model) => ({
    ...model,
    builds: model.builds.map((build) => {
      const missing = model.id === runningModelId ? [] : build.files.filter((file) => !isHere(file))
      return { ...build, fit: buildFit(build, facts, missing), speed: null }
    }),
  }))
  const abilities = [...new Set(models.flatMap((model) => model.abilities))]
  const picks = new Map(
    abilities.map((ability) => [ability, recommendedModel(models, ability, facts)]),
  )
  return models.map((model) => ({
    ...model,
    recommendedFor: abilities.filter((ability) => picks.get(ability) === model.id),
  }))
}
