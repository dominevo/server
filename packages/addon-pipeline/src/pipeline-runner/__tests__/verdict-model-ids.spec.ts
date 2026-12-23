/**
 * A verdict file is named after the model FILE the probe loaded, not after the
 * catalog id (#1484): `dominevo-yolov9t-320-int8.GPU.ovprobe.json` belongs to
 * the catalog model `yolov9t-320-int8`. The mapping is the catalog's own file
 * name for the format; the names below come out of the real catalog.
 */
import { describe, expect, it } from 'vitest'
import { ALL_STEPS } from '../../detection-pipeline/registry/step-definitions.js'
import { catalogModelIdOfStem, fileStemOfUrl } from '../verdict-model-ids.js'

const catalog = ALL_STEPS.flatMap((s) => s.models)

function realStem(modelId: string, format: 'openvino' | 'coreml'): string {
  const entry = catalog.find((m) => m.id === modelId)
  const url = entry?.formats[format]?.url
  if (url === undefined) throw new Error(`the catalog has no ${format} build of ${modelId}`)
  return fileStemOfUrl(url)
}

describe('catalogModelIdOfStem', () => {
  it('maps the file names a real node holds to the catalog ids', () => {
    expect(catalogModelIdOfStem('openvino', 'dominevo-yolov9t-320-int8')).toBe('yolov9t-320-int8')
    // The base build's OpenVINO file IS the fp16 export: no id ends in "-fp16".
    expect(catalogModelIdOfStem('openvino', 'dominevo-yolov9t-320-fp16')).toBe('yolov9t-320')
    expect(catalogModelIdOfStem('openvino', 'dominevo-rfdetr-package')).toBe('rfdetr-package')
    expect(catalogModelIdOfStem('openvino', 'vehicle-type-v1')).toBe('vehicle-type-v1')
  })

  it('maps the file name the catalog itself declares, whatever its prefix', () => {
    for (const id of ['yolov9t-320-int8', 'rfdetr-package', 'vehicle-type-v1']) {
      expect(catalogModelIdOfStem('openvino', realStem(id, 'openvino'))).toBe(id)
    }
  })

  it('maps a Core ML package name', () => {
    expect(catalogModelIdOfStem('coreml', realStem('yolov9t-320', 'coreml'))).toBe('yolov9t-320')
  })

  it('maps a file the catalog no longer lists to null, never by stripping a prefix', () => {
    expect(catalogModelIdOfStem('openvino', 'camstack-yolov9m-320-int8')).toBeNull()
    expect(catalogModelIdOfStem('openvino', 'yolov9t-320-int8')).toBeNull()
  })

  it('does not read an OpenVINO name as a Core ML one', () => {
    expect(catalogModelIdOfStem('coreml', 'dominevo-yolov9t-320-int8')).toBeNull()
  })

  it('has no two catalog models that share one file name per format', () => {
    for (const format of ['openvino', 'coreml'] as const) {
      const byStem = new Map<string, Set<string>>()
      for (const m of catalog) {
        const url = m.formats[format]?.url
        if (url === undefined) continue
        const stem = fileStemOfUrl(url)
        byStem.set(stem, (byStem.get(stem) ?? new Set()).add(m.id))
      }
      const shared = [...byStem].filter(([, ids]) => ids.size > 1).map(([stem]) => stem)
      expect(shared).toEqual([])
    }
  })
})
