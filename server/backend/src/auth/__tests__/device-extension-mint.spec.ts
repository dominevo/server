/**
 * The `device-extension` scope is issued by the hub to a registered phone (planning#1285):
 * no hand mint carries it, an admin's included.
 *
 * Disarm: put the device-extension refusal back after the admin shortcut of `scopesWithin`
 * and the admin row fails.
 */
import { DEVICE_EXTENSION_SCOPE } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { scopesWithin } from '../scope-escalation.js'

describe('minting device-extension by hand', () => {
  it('is refused for an admin and for a person', () => {
    expect(scopesWithin([DEVICE_EXTENSION_SCOPE], ['*']).ok).toBe(false)
    expect(scopesWithin([DEVICE_EXTENSION_SCOPE], []).ok).toBe(false)
  })
})
