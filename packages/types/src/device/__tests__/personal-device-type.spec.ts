import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DeviceRole, DeviceType } from '../device-type.js'
import { DEVICE_ROLE_ICON, DEVICE_TYPE_ICON } from '../device-icon.js'
import { DEVICE_TYPE_CONTROL_KIND } from '../device-control-resolution.js'
import { CONTAINER_PRIMARY_CHILD_RULES } from '../container-primary-child.js'
import { capAppliesToDeviceKind } from '../device-kind.js'
import { HERO_LAYOUT_BY_TYPE } from '../hero/hero-layout.js'
import { HERO_LOOK_BY_ROLE, HERO_LOOK_BY_TYPE } from '../hero/hero-look.js'
import { HERO_SCENE_BY_ROLE, HERO_SCENE_BY_TYPE } from '../hero/hero-scene.js'
import { batteryCapability } from '../../capabilities/battery.cap.js'
import { presenceCapability } from '../../capabilities/presence.cap.js'
import { accessoriesCapability } from '../../capabilities/accessories.cap.js'

/** What a person carries: a phone, a tablet, an e-reader, a watch. */
const PERSONAL_ROLES = [
  DeviceRole.PersonalPhone,
  DeviceRole.PersonalTablet,
  DeviceRole.PersonalEReader,
  DeviceRole.PersonalWatch,
  DeviceRole.PersonalOther,
] as const

const ROLE_LABEL_KEYS = [
  'personalPhone',
  'personalTablet',
  'personalEReader',
  'personalWatch',
  'personalOther',
] as const

const TYPE_TABLES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  DEVICE_TYPE_ICON,
  DEVICE_TYPE_CONTROL_KIND,
  HERO_LAYOUT_BY_TYPE,
  HERO_LOOK_BY_TYPE,
  HERO_SCENE_BY_TYPE,
}

const ROLE_TABLES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  DEVICE_ROLE_ICON,
  HERO_LOOK_BY_ROLE,
  HERO_SCENE_BY_ROLE,
}

function lookup(tree: unknown, path: readonly string[]): unknown {
  let node: unknown = tree
  for (const part of path) {
    if (typeof node !== 'object' || node === null) return undefined
    node = Object.entries(node).find(([key]) => key === part)?.[1]
  }
  return node
}

function readCatalog(lang: 'en' | 'it'): unknown {
  const url = new URL(`../../../../addon-admin-ui/src/i18n/${lang}.json`, import.meta.url)
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8'))
}

describe('personal-device type', () => {
  it('is a device type with the five roles of a carried device', () => {
    expect(DeviceType.PersonalDevice).toBe('personal-device')
    expect(PERSONAL_ROLES).toEqual(['phone', 'tablet', 'e-reader', 'watch', 'other'])
  })

  it('has an entry in every per-type table for every DeviceType value', () => {
    for (const [name, table] of Object.entries(TYPE_TABLES)) {
      for (const type of Object.values(DeviceType)) {
        expect(table[type], `${name}[${type}]`).toBeDefined()
      }
    }
  })

  it('has an entry in every per-role table for every personal role', () => {
    for (const [name, table] of Object.entries(ROLE_TABLES)) {
      for (const role of PERSONAL_ROLES) {
        expect(table[role], `${name}[${role}]`).toBeDefined()
      }
    }
  })

  it('draws a smartphone', () => {
    expect(DEVICE_TYPE_ICON[DeviceType.PersonalDevice]).toBe('smartphone')
  })

  it('stands for itself as a container primary', () => {
    expect(
      CONTAINER_PRIMARY_CHILD_RULES.some(
        (rule) => rule.deviceType === DeviceType.PersonalDevice && rule.primary === 'self',
      ),
    ).toBe(true)
  })

  it('takes battery, presence and accessories', () => {
    for (const cap of [batteryCapability, presenceCapability, accessoriesCapability]) {
      expect(capAppliesToDeviceKind(cap, DeviceType.PersonalDevice, DeviceRole.PersonalPhone)).toBe(
        true,
      )
    }
  })

  it('has a label in en and it', () => {
    for (const lang of ['en', 'it'] as const) {
      const catalog = readCatalog(lang)
      const type = lookup(catalog, ['uiLibrary', 'deviceMeta', 'type', 'personalDevice'])
      expect(typeof type, `${lang} type label`).toBe('string')
      for (const key of ROLE_LABEL_KEYS) {
        const role = lookup(catalog, ['uiLibrary', 'deviceMeta', 'role', key])
        expect(typeof role, `${lang} role ${key}`).toBe('string')
      }
    }
  })
})
