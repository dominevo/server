/**
 * Which catalog model a saved load verdict is about (#1484).
 *
 * A probe names its verdict after the model FILE it loaded (`<file stem>.<DEVICE>.ovprobe.json`),
 * and the file on disk is named after the catalog's own URL for that format
 * (`dominevo-yolov9t-320-int8.xml` for the catalog id `yolov9t-320-int8`). The
 * two differ, and no rule relates them, so the mapping is the catalog's: the
 * URL's file name per (format, entry). A file the catalog no longer lists (a
 * model that was removed or renamed) maps to null and is nobody's.
 */
import type { ModelCatalogEntry, ProbeFormat } from '@dominevo/types'
import { ALL_STEPS } from '../detection-pipeline/registry/step-definitions.js'

/** The file name of a catalog URL without its extension (`.../dominevo-x.xml` is `dominevo-x`). */
export function fileStemOfUrl(url: string): string {
  const base = url.split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

export type ModelIdOfStem = (format: ProbeFormat, stem: string) => string | null

/** The mapping over the given catalog entries (the first entry to declare a file name owns it). */
export function modelIdOfStemFrom(models: readonly ModelCatalogEntry[]): ModelIdOfStem {
  const byFormat: Record<ProbeFormat, Map<string, string>> = {
    openvino: new Map(),
    coreml: new Map(),
  }
  for (const model of models) {
    for (const format of ['openvino', 'coreml'] as const) {
      const url = model.formats[format]?.url
      if (url === undefined) continue
      const stem = fileStemOfUrl(url)
      if (!byFormat[format].has(stem)) byFormat[format].set(stem, model.id)
    }
  }
  return (format, stem) => byFormat[format].get(stem) ?? null
}

/** The mapping over every model of every pipeline step. */
export const catalogModelIdOfStem: ModelIdOfStem = modelIdOfStemFrom(
  ALL_STEPS.flatMap((step) => step.models),
)
