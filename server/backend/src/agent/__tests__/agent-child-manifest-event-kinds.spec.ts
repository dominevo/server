import { describe, expect, it } from 'vitest'
import { HubNodeRegistry } from '@dominevo/server/system'
import type { AddonEventKind } from '@dominevo/types'
import { buildChildUdsManifest } from '../../core/moleculer/moleculer.service.js'
import { buildAgentChildUdsManifest } from '../agent-child-manifest.js'

const kind: AddonEventKind = {
  kind: 'cooling-off',
  label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: { reason: { type: 'string' } } },
}
const caps = [{ capName: 'switch', mode: 'singleton' as const, addonId: 'matter-broker' }]

describe('a runner register frame carries its addons event kinds into the manifest (planning#855)', () => {
  it('hub-local child: buildChildUdsManifest keeps them per addon', () => {
    const params = buildChildUdsManifest('hub/matter', 'matter', caps, {
      'matter-broker': [kind],
    })
    expect(params.addons.find((a) => a.addonId === 'matter-broker')?.eventKinds).toEqual([kind])
  })

  it('agent child: the kinds survive the subtree registry and the aggregate the agent sends up', () => {
    const subtree = new HubNodeRegistry()
    subtree.registerNode(
      buildAgentChildUdsManifest('agent-a/matter', 'matter', caps, ['matter-broker'], {
        'matter-broker': [kind],
      }),
    )
    const manifest = subtree.getNodeManifest('agent-a/matter')
    expect(manifest?.find((a) => a.addonId === 'matter-broker')?.eventKinds).toEqual([kind])
  })
})
