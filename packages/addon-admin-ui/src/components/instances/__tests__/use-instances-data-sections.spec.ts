import { describe, expect, it } from 'vitest'
import type { IntegrationInstance, IntegrationInstanceDescription } from '@dominevo/types'
import { buildRows, sectionHolder, sectionProviders, type HolderData } from '../instances-model'

const description: IntegrationInstanceDescription = {
  role: 'devices',
  instanceMode: 'multiple',
  kind: 'account',
  canTest: true,
  kinds: [
    { id: 'account', label: 'Account', functionCap: 'broker' },
    { id: 'integration', label: 'Integration', functionCap: 'device-provider' },
  ],
}
const inst = (id: string, kind: string): IntegrationInstance => ({
  id,
  name: id,
  configured: true,
  kind,
  formValues: {},
})
const holder: HolderData = {
  addonId: 'dual',
  description,
  instances: [inst('a1', 'account'), inst('i1', 'integration')],
}

describe('sectionHolder — a page section is a filter on kinds[].functionCap', () => {
  it('one holder, two kinds, two sections: each sees only its own', () => {
    const broker = sectionHolder(holder, 'broker')
    const devices = sectionHolder(holder, 'device-provider')
    expect(broker?.instances.map((i) => i.id)).toEqual(['a1'])
    expect(broker?.description.kinds?.map((k) => k.id)).toEqual(['account'])
    expect(devices?.instances.map((i) => i.id)).toEqual(['i1'])
  })
  it('a holder with nothing in the section is dropped', () => {
    expect(sectionHolder(holder, 'smtp-provider')).toBeNull()
  })
})

describe('sectionProviders — a holder with no kind in the section is not a provider of it', () => {
  // A device integration whose servers also serve `broker` (alsoServes): it provides the broker
  // cap, holds instances, and none of its kinds is a broker kind.
  const alsoBroker: HolderData = {
    addonId: 'server-provider',
    description: {
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'server',
      canTest: true,
      kinds: [
        {
          id: 'connection',
          label: 'Server',
          functionCap: 'device-provider',
          alsoServes: ['broker'],
          brokerKind: 'server',
        },
      ],
    },
    instances: [inst('s1', 'connection')],
  }
  const providers = [
    { addonId: 'dual', isActive: true },
    { addonId: 'server-provider', isActive: true },
    { addonId: 'plain', isActive: true },
  ]

  it('drops it from the broker section: no fixed row, no switch on its broker cap', () => {
    const inSection = sectionProviders(providers, [holder, alsoBroker], 'broker')
    expect(inSection.map((p) => p.addonId)).toEqual(['dual', 'plain'])
    const holders = [holder, alsoBroker].flatMap((h) => {
      const own = sectionHolder(h, 'broker')
      return own === null ? [] : [own]
    })
    const rows = buildRows({
      functionProviders: inSection,
      holders,
      displayNames: new Map(),
      descriptions: new Map(),
    })
    expect(rows.map((r) => r.key)).toEqual(['dual:a1', 'fixed:plain'])
  })

  it('keeps it in its own section, and keeps a holder that has not answered yet', () => {
    expect(
      sectionProviders(providers, [holder, alsoBroker], 'device-provider').map((p) => p.addonId),
    ).toEqual(['dual', 'server-provider', 'plain'])
    expect(sectionProviders(providers, [], 'broker').map((p) => p.addonId)).toEqual([
      'dual',
      'server-provider',
      'plain',
    ])
  })
})
