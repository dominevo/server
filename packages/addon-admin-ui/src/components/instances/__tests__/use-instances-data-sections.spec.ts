import { describe, expect, it } from 'vitest'
import type { IntegrationInstance, IntegrationInstanceDescription } from '@dominevo/types'
import { sectionHolder, sectionRows, type HolderData } from '../instances-model'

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

describe('sectionRows: a provider that reaches the section cap only through alsoServes', () => {
  // An account integration whose accounts are brokers and also send mail: it provides
  // `smtp-provider`, holds instances, and none of its kinds is a mail kind.
  const accounts: HolderData = {
    addonId: 'account-services',
    description: {
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'account',
      canTest: true,
      kinds: [
        {
          id: 'account',
          label: 'Account',
          functionCap: 'broker',
          alsoServes: ['smtp-provider'],
          brokerKind: 'account',
        },
      ],
    },
    instances: [inst('acc1', 'account')],
  }
  // A device integration whose servers are also brokers.
  const servers: HolderData = {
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
  const rowsOf = (functionCap: string, addonIds: readonly string[]): readonly string[] =>
    sectionRows({
      functionProviders: addonIds.map((addonId) => ({ addonId, isActive: true })),
      answered: [accounts, servers],
      functionCap,
      displayNames: new Map(),
      descriptions: new Map(),
    }).map((r) => r.key)

  it('the mail section keeps the fixed row of the account provider: its accounts are not listed there', () => {
    expect(rowsOf('smtp-provider', ['account-services', 'plain-mail'])).toEqual([
      'fixed:account-services',
      'fixed:plain-mail',
    ])
  })

  it('the broker section lists the accounts as rows and keeps the fixed row of the server provider', () => {
    expect(rowsOf('broker', ['account-services', 'server-provider'])).toEqual([
      'account-services:acc1',
      'fixed:server-provider',
    ])
  })

  it('a holder that has not answered yet keeps its fixed row', () => {
    const rows = sectionRows({
      functionProviders: [{ addonId: 'account-services', isActive: true }],
      answered: [],
      functionCap: 'broker',
      displayNames: new Map(),
      descriptions: new Map(),
    })
    expect(rows.map((r) => r.key)).toEqual(['fixed:account-services'])
  })
})
