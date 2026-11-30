import { describe, expect, it } from 'vitest'
import { ICON_KEYS } from '../../device/icon-catalog.generated.js'
import { frameworkCatalogLookup } from '../../i18n/framework-catalogs-node.js'
import { REMOTE_KNOWN_ROLES } from '../remote-roles.js'
import {
  REMOTE_CUSTOM_ROLE_ICON,
  REMOTE_ROLE_VOCABULARY,
  remoteRoleIcon,
  remoteRoleLabel,
} from '../remote-role-vocabulary.js'

const lookupIt = frameworkCatalogLookup('it')

const ICONS: ReadonlySet<string> = new Set(ICON_KEYS)

describe('remote role vocabulary', () => {
  it.each(REMOTE_KNOWN_ROLES)('%s has a label in every locale and a catalogue icon', (role) => {
    const entry = REMOTE_ROLE_VOCABULARY[role]
    expect(entry.label.en.trim()).not.toBe('')
    expect(entry.label.key).toBe(`vocab:remoteRole.${role}`)
    expect(remoteRoleLabel(role, 'it', lookupIt).trim()).not.toBe('')
    expect(ICONS.has(entry.icon)).toBe(true)
  })

  it('reads the Italian name from the catalog, not the English', () => {
    expect(remoteRoleLabel('power_on', 'it', lookupIt)).toBe('Accendi')
    expect(remoteRoleLabel('power_on', 'en')).toBe('Power on')
  })

  it('carries no entry for a role outside the enum', () => {
    expect(Object.keys(REMOTE_ROLE_VOCABULARY).sort()).toEqual([...REMOTE_KNOWN_ROLES].sort())
  })

  it('a custom role wears the fallback icon and its key as name', () => {
    expect(ICONS.has(REMOTE_CUSTOM_ROLE_ICON)).toBe(true)
    expect(remoteRoleIcon('custom:hdmi_1')).toBe(REMOTE_CUSTOM_ROLE_ICON)
    expect(remoteRoleLabel('custom:hdmi_1', 'en')).toBe('hdmi 1')
    expect(remoteRoleLabel('volume_up', 'it', lookupIt)).toBe('Volume su')
    expect(remoteRoleLabel('source_select', 'it', lookupIt)).toBe('Sorgenti')
    expect(remoteRoleLabel('digit_7', 'it', lookupIt)).toBe('7')
  })
})
