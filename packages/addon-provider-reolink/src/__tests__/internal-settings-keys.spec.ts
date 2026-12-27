/**
 * The settings keys this addon keeps for itself are named to the stale-data audit, so a clean-up is
 * never offered for them (planning#1668). Asked of the addon as the audit asks it.
 *
 * Disarm: remove `internalSettingsKeys` from the addon and every case fails.
 */
import { describe, expect, it } from 'vitest'
import { ReolinkProviderAddon } from '../addon.js'

const KEPT = ['mailboxPending', 'mailboxPendingPassword']

describe('provider-reolink: its own settings keys', () => {
  it.each(KEPT)('%s is declared before anything opened it', async (key) => {
    expect((await new ReolinkProviderAddon().getDeclaredSettingsKeys()).keys).toContain(key)
  })
})
