/**
 * Whether this node has any object detector a camera could run on an engine of `format` (D1322). A model
 * without room stops the engine only when the answer is no: the node default is not the model any
 * camera runs (D927), so its absence says nothing about the cameras.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
// eslint-disable-next-line no-restricted-imports -- build-time dep, the same waiver the provider uses for the shared model downloader.
import { collectModelFiles } from '@dominevo/server/system/addon-utils'
import type { ModelCatalogEntry, ModelFormat } from '@dominevo/types'
import type { CustomModelsByStep } from '../shared/custom-model-catalog.js'
import { ROOT_DETECTOR_STEP_ID, withSetBuild } from './engine/coral-cocompiled-set.js'
import { isModelLabelsFile } from './engine/engine-factory.js'
import { EDGETPU_COCOMPILED_SETS } from './registry/edgetpu-cocompiled-sets.js'
import { ALL_STEPS } from './registry/step-definitions.js'

function isFilled(file: string): boolean {
  return (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 0
}

/** Every file it runs on is there, at any revision: an older complete copy still serves. */
function isUsable(modelsDir: string, entry: ModelCatalogEntry, format: ModelFormat): boolean {
  const build = entry.formats[format]
  if (build === undefined) return false
  const extras = new Set((entry.extraFiles ?? []).map(({ filename }) => filename))
  const [main, ...others] = collectModelFiles(entry, format)
  if (main === undefined) return false
  const needed = others.filter((file) => !extras.has(file) || isModelLabelsFile(file))
  const mainFile = build.isDirectory ? path.join(main, 'Manifest.json') : main
  return [mainFile, ...needed].every((file) => isFilled(path.join(modelsDir, file)))
}

/** The files a pool may load `entry` from: its own, and on a Coral the co-compiled ones (D724). */
function buildsOf(
  stepId: string,
  entry: ModelCatalogEntry,
  format: ModelFormat,
): readonly ModelCatalogEntry[] {
  if (format !== 'tflite') return [entry]
  const members = EDGETPU_COCOMPILED_SETS.flatMap((set) => set.members).filter(
    (member) => member.stepId === stepId && member.modelId === entry.id,
  )
  return [entry, ...members.map((member) => withSetBuild(entry, member))]
}

export function hasDetectorOnDisk(
  modelsDir: string,
  format: ModelFormat,
  custom: CustomModelsByStep,
): boolean {
  return ALL_STEPS.filter(({ id }) => id === ROOT_DETECTOR_STEP_ID).some(({ id, models }) =>
    [...models, ...(custom.get(id) ?? [])]
      .flatMap((entry) => buildsOf(id, entry, format))
      .some((entry) => isUsable(modelsDir, entry, format)),
  )
}
