/**
 * An addon outside the repo registers its providers from `@dominevo/types/addon`,
 * never the schema barrel (D28, planning#833). The light entry must carry the same
 * capability definitions the barrel does, by identity.
 */
import { describe, expect, it } from 'vitest'
import * as addon from '../addon.js'
import * as barrel from '../index.js'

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
