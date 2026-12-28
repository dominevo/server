/**
 * The hub finds a device by what its type and role are called (`deviceKindNames`,
 * planning#1713). Those words must be the ones the interface shows: a person types
 * what they read.
 */
import {
  DEVICE_ROLE_NAMES,
  DEVICE_TYPE_NAMES,
  DeviceRole,
  DeviceType,
  frameworkStoreLookup,
  phraseText,
} from '@dominevo/types'
import { deviceRoleLabel, deviceTypeLabel } from '@dominevo/ui-library'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clearVocabCatalogs, installVocabCatalog } from '../../test-setup/vocab-catalog'
import i18n from '../index'
import { bridgeUiText } from '../ui-text-bridge'

beforeAll(() => {
  installVocabCatalog('it')
})
afterAll(clearVocabCatalogs)

describe.each([
  'en',
  'it',
] as const)('the kind names in %s are the ones the interface shows', (lng) => {
  const t = bridgeUiText(i18n.getFixedT(lng))

  it.each(Object.values(DeviceType))('type %s', (type) => {
    expect(phraseText(DEVICE_TYPE_NAMES[type], frameworkStoreLookup(lng))).toBe(
      deviceTypeLabel(type, t),
    )
  })

  it.each(Object.values(DeviceRole))('role %s', (role) => {
    expect(phraseText(DEVICE_ROLE_NAMES[role], frameworkStoreLookup(lng))).toBe(
      deviceRoleLabel(role, t),
    )
  })
})
