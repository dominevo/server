/** A personal device whose position nobody knows still says what it is, and that it answers (planning#1422). */
import { describe, expect, it } from 'vitest'
import { DeviceRole, DeviceType } from '../../device-type.js'
import { buildWire } from './hero-test-kit.js'

interface PersonalCase {
  readonly role?: DeviceRole | null
  readonly online?: boolean
  readonly type?: DeviceType
  readonly level?: number | null
}

function personal({
  role = DeviceRole.PersonalPhone,
  online = true,
  type = DeviceType.PersonalDevice,
  level,
}: PersonalCase) {
  return buildWire({
    device: { id: 7, type, role, name: 'Device', online },
    caps: level === undefined ? ['location'] : ['location', 'battery'],
    features: [],
    slices:
      level === undefined
        ? {}
        : { battery: { level, charging: 'none', sleeping: false, lastUpdated: 0 } },
    now: 0,
    remoteCommands: null,
    access: { canActuate: true },
  })
}

describe('a personal device without a position', () => {
  it('says its charge, in both languages, and its state stays unknown', () => {
    const m = personal({ level: 64 })
    expect(m.title).toEqual({ en: 'Battery 64%', it: 'Batteria 64%' })
    expect(m.state).toBe('unknown')
  })

  it.each([[undefined], [null]])('says that it is online when its charge is %s', (level) => {
    expect(personal({ level }).title).toEqual({ en: 'Online', it: 'Online' })
  })

  it('offline stays offline, and another kind keeps its dash', () => {
    expect(personal({ online: false, level: 64 }).state).toBe('offline')
    expect(personal({ type: DeviceType.Generic, role: null, level: 64 }).title.en).not.toContain(
      'Battery',
    )
  })

  it.each([
    [DeviceRole.PersonalPhone, 'smartphone'],
    [DeviceRole.PersonalOther, 'smartphone'],
    [null, 'smartphone'],
    [DeviceRole.PersonalTablet, 'tablet'],
    [DeviceRole.PersonalEReader, 'book-open'],
    [DeviceRole.PersonalWatch, 'watch'],
  ] as const)('%s has the %s icon', (role, icon) => {
    expect(personal({ role }).look.icon).toBe(icon)
  })
})
