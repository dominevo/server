/** What installing a model means on disk: its files, under the names a node keeps them. */
import * as path from 'node:path'
import type { AiEngineId, ManagedModel, ManagedModelRef } from '@dominevo/types'
import {
  catalogById,
  entryForRef,
  extraFilenameOf,
  fileNameOf,
  LLM_MODEL_CATALOG,
} from './llm-model-catalog.js'

export interface PlannedFile {
  readonly url: string
  readonly filename: string
  /** `null` = the reference did not say. */
  readonly sizeBytes: number | null
  /** `null` = not pinned: the file cannot be checked. */
  readonly sha256: string | null
  /** Names an earlier version kept it under. The file there may be another model's. */
  readonly formerNames?: readonly string[]
}

function withFormerNames(file: PlannedFile, stored: readonly string[] = []): PlannedFile {
  const names = new Set([...stored, fileNameOf(file.url)])
  names.delete(file.filename)
  return names.size === 0 ? file : { ...file, formerNames: [...names] }
}

export interface ModelPlan {
  readonly modelId: string
  readonly engine: AiEngineId
  /** The weights first: a mistyped address fails on the file that matters. */
  readonly files: readonly PlannedFile[]
  /** A file somebody put on the node. Nothing is ever fetched for it. */
  readonly localPath?: string
  /** The built-in model this is, with its builds. Absent = a custom one. */
  readonly model?: ManagedModel
}

/** `null` = no such model. */
export function planOf(ref: ManagedModelRef): ModelPlan | null {
  if (ref.kind === 'catalog') {
    const model = catalogById(ref.catalogId)?.meta
    const [build] = model?.builds ?? []
    if (model === undefined || build === undefined) return null
    return {
      modelId: model.id,
      engine: build.engine,
      files: build.files.map((file) => withFormerNames(file)),
      model,
    }
  }
  const resolution = entryForRef(ref)
  if (resolution === null) return null
  const custom = { modelId: resolution.entry.id, engine: 'llama-cpp' as const }
  if (ref.kind === 'path') return { ...custom, files: [], localPath: ref.path }
  return {
    ...custom,
    files: [
      {
        url: ref.url,
        filename: fileNameOf(ref.url),
        sizeBytes: ref.sizeBytes ?? null,
        sha256: ref.sha256 ?? null,
      },
      ...(ref.extraFiles ?? []).map((extra) =>
        withFormerNames(
          {
            url: extra.url,
            filename: extraFilenameOf(ref.url, extra.filename),
            sizeBytes: extra.sizeBytes,
            sha256: extra.sha256 ?? null,
          },
          [path.basename(extra.filename)],
        ),
      ),
    ],
  }
}

/** Where the weights of a model are on this node. */
export function weightsPathOf(plan: ModelPlan, modelsDir: string): string {
  if (plan.localPath !== undefined) return plan.localPath
  const [weights] = plan.files
  if (weights === undefined) throw new Error(`model ${plan.modelId} has no files`)
  return path.join(modelsDir, weights.filename)
}

/** The built-in model whose weights carry this file name. */
export function catalogPlanOfFile(file: string): ModelPlan | null {
  const model = LLM_MODEL_CATALOG.find(({ entry }) => entry.formats.gguf?.url.endsWith(`/${file}`))
  return model === undefined ? null : planOf({ kind: 'catalog', catalogId: model.meta.id })
}

/** Whether a stored reference runs on this file of a node. */
export function refUsesFile(ref: ManagedModelRef, file: string): boolean {
  if (ref.kind === 'path') return path.basename(ref.path) === file
  return planOf(ref)?.files.some(({ filename }) => filename === file) === true
}
