/**
 * Ecowitt gateways as typed records (planning#416, D1007): the reconciler reads the record.
 */
import { describe, expect, it } from 'vitest'
import { connectionFromSettings } from '../config.js'
import { settingsReadOf } from '../ecowitt-instances.js'

describe('ecowitt reconciler reads the record', () => {
  it('a record with its secrets read is a usable connection with its password', () => {
    const stored = settingsReadOf({
      id: 'int_0034',
      body: { name: 'G', transport: 'local', host: '10.0.34.1', password: 'pw' },
      enabled: true,
      secrets: 'resolved',
    })
    expect(stored.secretsLocked).toBe(false)
    expect(connectionFromSettings(stored.values, stored.secretsLocked)?.passwordLocked).toBe(false)
  })

  it('a record whose secrets the keychain could not serve is locked, never an empty password', () => {
    const stored = settingsReadOf({
      id: 'int_0034',
      body: { name: 'G', transport: 'local', host: '10.0.34.1' },
      enabled: true,
      secrets: 'unavailable',
    })
    expect(stored.secretsLocked).toBe(true)
    expect(connectionFromSettings(stored.values, stored.secretsLocked)?.passwordLocked).toBe(true)
  })

  it('an absent record reads as no usable connection', () => {
    const stored = settingsReadOf(null)
    expect(connectionFromSettings(stored.values, stored.secretsLocked)).toBeNull()
  })
})
