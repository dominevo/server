/**
 * The adoption tools an assistant sees (planning#1455): a bounded read, a refresh, and an adoption
 * by explicit pick with a preview. The unbounded `adoptionAdopt` and `adoptionRelease` carry no tool.
 */
import { describe, expect, it } from 'vitest'
import { deviceManagerCapability } from '../device-manager.cap.js'

const methods = deviceManagerCapability.methods

describe('device-manager adoption tools', () => {
  it('lists candidates without a page size and adopts through the picked method with a preview', () => {
    expect(methods.adoptionListCandidates.mcp).toMatchObject({
      tool: 'configure_list_adoption_candidates',
      effect: 'read',
      omit: ['pageSize'],
    })
    expect(methods.adoptionAdoptPicked.mcp).toMatchObject({
      tool: 'configure_adopt_devices',
      effect: 'write',
      preview: { method: 'adoptionPreviewPicked' },
    })
    expect(methods.adoptionRefresh.mcp).toBeUndefined()
    expect(methods.adoptionRefreshCandidates.mcp).toMatchObject({ effect: 'write' })
  })

  it('offers no unbounded adoption, release or job', () => {
    for (const name of ['adoptionAdopt', 'adoptionRelease', 'adoptionStartJob'] as const) {
      expect(methods[name].mcp).toBeUndefined()
    }
  })
})
