/** What the first device pages showed wrong (planning#1422): numbers in the reader's language, a siren and a bolt drawn as what they do. */
import { describe, expect, it } from 'vitest'
import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { buildHeroModel, type HeroModelInput } from '../build-hero-model.js'
import { formatDegrees, thermalGoal, thermalStatusText } from '../climate-view.js'
import { heroNumber } from '../hero-draft.js'
import { resolveHeroModel, resolveHeroText } from '../hero-resolve.js'
import type { HeroModel } from '../hero-model.js'

const NOW = 1_700_000_000_000

function served(
  type: string,
  role: string | null,
  slices: HeroModelInput['slices'],
  features: readonly string[] = [],
): HeroModel {
  return resolveHeroModel(
    buildHeroModel({
      device: { id: 1, type, role, name: 'Sample', online: true },
      caps: Object.keys(slices),
      features,
      slices,
      now: NOW,
      remoteCommands: null,
      access: { canActuate: true },
    }),
    frameworkCatalogLookup,
  )
}

const both = (en: string, it: string): { en: string; it: string } => ({ en, it })

describe('a number in the language of the reader', () => {
  it('has the decimal sign of the language, and none when it is whole', () => {
    const text = (n: number, digits: number, unit?: string) =>
      resolveHeroText(heroNumber(n, digits, unit), frameworkCatalogLookup)
    expect(text(23.44, 1, '°')).toEqual(both('23.4°', '23,4°'))
    expect(text(22, 1, '°')).toEqual(both('22°', '22°'))
    expect(text(-0.55, 2, ' kW')).toEqual(both('-0.55 kW', '-0,55 kW'))
  })

  it('also inside a goal, a measured value and a range', () => {
    const text = (p: ReturnType<typeof thermalStatusText>) =>
      p === null ? null : resolveHeroText(p, frameworkCatalogLookup)
    expect(text(thermalStatusText(21.5, 22.3))).toEqual(both('21.5° (22.3°)', '21,5° (22,3°)'))
    expect(text(thermalStatusText(null, 22.3))).toEqual(both('22.3°', '22,3°'))
    expect(text(thermalStatusText(thermalGoal(null, { low: 19.5, high: 24 }), null))).toEqual(
      both('19.5–24°', '19,5–24°'),
    )
    expect(text(thermalStatusText(null, null))).toBeNull()
    expect(text(formatDegrees(20.04))).toEqual(both('20°', '20°'))
  })
})

describe('a fan says its mode as its choices do', () => {
  it('with a capital, in the tile and in the row', () => {
    const fan = served(DeviceType.Fan, null, {
      'fan-control': {
        speed: 40,
        preset: 'natural',
        availablePresets: ['natural', 'sleep'],
        oscillating: null,
        direction: null,
        lastChangedAt: NOW,
      },
    })
    expect(fan.sideTiles.right[0]?.value.it).toBe('Natural')
    expect(fan.rows.find((r) => r.id === 'fan')?.status?.en).toContain('Natural')
  })
})

describe('a siren', () => {
  const siren = (on: boolean | null, role: string | null = null, type = DeviceType.Siren) =>
    served(type, role, { switch: { on, lastChangedAt: NOW } })

  it('has its own icon, and is the alarm red only while it sounds', () => {
    expect(siren(true).look).toMatchObject({ icon: 'siren', tone: 'danger' })
    expect(siren(false).look).toMatchObject({ icon: 'siren', tone: 'muted' })
    expect(siren(null).look).toMatchObject({ icon: 'siren', tone: 'muted' })
    expect(siren(true, DeviceRole.Siren, DeviceType.Switch).look).toMatchObject({
      icon: 'siren',
      tone: 'danger',
    })
  })
})

describe('a bolt that moves', () => {
  const lock = (state: string): HeroModel =>
    served(DeviceType.Lock, null, { 'lock-control': { state, lastChangedAt: NOW } }, [
      DeviceFeature.LockOpen,
    ])

  it('shows where it is going: open while it opens, closed while it closes', () => {
    expect(lock('unlocking').look.icon).toBe('lock-open')
    expect(lock('locking').look.icon).toBe('lock')
    expect(lock('unlocking').look.tone).toBe(lock('locking').look.tone)
  })
})
