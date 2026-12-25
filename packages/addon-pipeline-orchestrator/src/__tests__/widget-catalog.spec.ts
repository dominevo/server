import { describe, expect, it } from 'vitest'
import { pipelineOrchestratorWidgets } from '../widget-catalog.js'

describe('the widgets of the pipeline orchestrator', () => {
  it('are all for a camera, so a dashboard offers no other device for them', () => {
    expect(pipelineOrchestratorWidgets).toHaveLength(2)
    for (const { requires } of pipelineOrchestratorWidgets) {
      expect(requires.deviceTypes).toEqual(['camera'])
    }
  })
})
