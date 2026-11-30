/**
 * The cluster step sliders are rebuilt from `CLUSTER_STEP_SETTING_FIELDS`. The
 * rebuild must carry the catalog keys of each field, or the slider stays
 * English whatever the operator's language.
 */
import { describe, expect, it } from 'vitest'
import { CLUSTER_STEP_SETTING_FIELDS, clusterStepSettingKey } from '@dominevo/types'
import { buildGlobalSettingsSections, CLUSTER_MODEL_SECTION_ID } from '../settings-ui-schemas.js'

describe('cluster step setting sliders', () => {
  it('forward the labelKey and descriptionKey of the declared field', () => {
    const section = buildGlobalSettingsSections({ fpsMinThresholdDefault: 0 }).find(
      (s) => s.id === CLUSTER_MODEL_SECTION_ID,
    )
    expect(section).toBeDefined()
    expect(CLUSTER_STEP_SETTING_FIELDS.length).toBeGreaterThan(0)
    for (const declared of CLUSTER_STEP_SETTING_FIELDS) {
      const built = section?.fields.find(
        (f) => f.key === clusterStepSettingKey(declared.stepId, declared.key),
      )
      const labelKey = built !== undefined && 'labelKey' in built ? built.labelKey : undefined
      const descriptionKey =
        built !== undefined && 'descriptionKey' in built ? built.descriptionKey : undefined
      expect(labelKey).toBe(declared.labelKey)
      expect(descriptionKey).toBe(declared.descriptionKey)
      expect(labelKey?.startsWith('server:')).toBe(true)
    }
  })
})
