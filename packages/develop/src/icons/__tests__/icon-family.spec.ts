import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkIcon } from '../check.js'
import { FAMILY_ICONS, readFamilyIcon } from '../family.js'
import { assembleIcon, BODY_PLACEHOLDER, iconKit } from '../kit.js'

const PACKAGES = path.resolve(import.meta.dirname, '../../../..')

/** The file each app really serves; `packages/develop/icons` holds copies for authors without a checkout. */
const SOURCES: Readonly<Record<string, string>> = {
  cameras: 'addon-pipeline-orchestrator/assets/viewer/app-icon.svg',
  admin: 'addon-admin-ui/assets/app-icon.svg',
  dashboards: 'addon-admin-ui/assets/dashboards-app-icon.svg',
  media: 'addon-media-library/assets/app-icon.svg',
  notifications: 'addon-post-analysis/assets/notifications-app-icon.svg',
  'net-tools': 'addon-net-tools/assets/icon.svg',
  chat: 'addon-ai/assets/chat-icon.svg',
  calendar: 'system/assets/calendars/app-icon.svg',
  intercom: 'system/assets/provider-personal-devices/app-icon.svg',
}

describe('the family icons shipped with the package', () => {
  it('names a source for every icon, and no other', () => {
    expect(FAMILY_ICONS.map((icon) => icon.id).toSorted()).toEqual(Object.keys(SOURCES).toSorted())
  })

  it.each(Object.entries(SOURCES))('%s is the icon the app serves (copy it again)', (id, file) => {
    expect(readFamilyIcon(id)).toBe(fs.readFileSync(path.join(PACKAGES, file), 'utf8'))
  })

  it.each(FAMILY_ICONS.map((icon) => icon.id))('%s passes the rules we ask of a new icon', (id) => {
    expect(checkIcon(readFamilyIcon(id)).findings.filter((f) => f.level === 'error')).toEqual([])
  })

  it('warns about the ring only for the three icons that have none', () => {
    const ringless = FAMILY_ICONS.filter((icon) =>
      checkIcon(readFamilyIcon(icon.id)).findings.some((f) => f.code === 'no-ring'),
    )
    expect(ringless.map((icon) => icon.id)).toEqual(['chat', 'calendar', 'intercom'])
  })

  it('names the known icons when asked for another', () => {
    expect(() => readFamilyIcon('../package')).toThrow(/Unknown icon.*cameras/)
  })
})

describe('icon_kit', () => {
  it('gives a skeleton that is a clean family icon once the body is in', () => {
    const { skeleton } = iconKit()
    expect(skeleton).toContain(BODY_PLACEHOLDER)
    const svg = skeleton.replace(
      BODY_PLACEHOLDER,
      '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>',
    )
    expect(checkIcon(svg)).toEqual({ ok: true, look: 'family', findings: [] })
  })

  it('puts the dot on the end of the ring, where the Dashboards icon has it', () => {
    expect(iconKit().pieces['ringDot']).toContain('cx="58.2" cy="37.47"')
    expect(readFamilyIcon('dashboards')).toContain('cx="58.2" cy="37.47"')
  })

  it('moves every ring piece together', () => {
    const { skeleton } = iconKit({ ring: { cy: 40 } })
    expect(skeleton).toContain('rotate(-14 32 40)')
    expect(skeleton).toContain('<rect x="0" y="40"')
    expect(skeleton).not.toContain('44')
  })

  it('gives one gradient across the whole body when it is several parts', () => {
    expect(iconKit().skeleton).not.toContain('userSpaceOnUse')
    expect(iconKit({ severalParts: true }).skeleton).toContain('userSpaceOnUse')
  })

  it('returns the examples that were asked for', () => {
    expect(iconKit().examples.map((e) => e.id)).toEqual(['dashboards'])
    expect(iconKit({ examples: ['chat', 'media'] }).examples.map((e) => e.id)).toEqual([
      'chat',
      'media',
    ])
  })

  it('refuses a label that would break out of its attribute', () => {
    expect(() => assembleIcon({ label: 'A" onload="x', body: '' })).toThrow(/label/)
  })
})
