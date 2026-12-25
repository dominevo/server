/**
 * An addon outside the repo registers its providers from `@dominevo/types/addon`,
 * never the schema barrel (D28, planning#833). The light entry must carry the same
 * capability definitions the barrel does, by identity.
 */
import { describe, expect, it } from 'vitest'
import * as addon from '../addon.js'
import * as barrel from '../index.js'
import * as notificationSource from '../notification-source.js'

const CAPABILITY_NAMES = [
  'integrationInstancesCapability',
  'logDestinationCapability',
  'deviceExportCapability',
  'deviceAdoptionCapability',
  'deviceRemovalHookCapability',
  'deviceProviderCapability',
  'notifierCapability',
  'storageProviderCapability',
] as const

describe('@dominevo/types/addon provider-registration surface', () => {
  it.each(CAPABILITY_NAMES)('exports %s identical to the barrel', (name) => {
    expect(addon[name]).toBeDefined()
    expect(addon[name]).toBe(barrel[name])
  })

  it('exports the record-backed helpers identical to the barrel', () => {
    expect(addon.RecordIntegrationInstances).toBe(barrel.RecordIntegrationInstances)
    expect(addon.defineEntryKind).toBe(barrel.defineEntryKind)
    expect(addon.entryBody).toBe(barrel.entryBody)
  })
})

describe('@dominevo/types/notification-source', () => {
  it('carries the capability of the barrel, and what its provider needs when a rule fires', () => {
    expect(notificationSource.notificationSourceCapability).toBe(
      barrel.notificationSourceCapability,
    )
    expect(notificationSource.ruleDevicesOf).toBe(barrel.ruleDevicesOf)
  })

  it('is not on the entry every runner loads (D28)', () => {
    expect(Object.keys(addon)).not.toContain('notificationSourceCapability')
  })
})
