/**
 * One verdict on tone and lit (planning#1639, D1275): the hero model, its row and the tile of the same
 * device never disagree on whether it is drawn solid.
 */
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceType } from '../../device-type.js'
import { resolveHeroModel, resolveHeroRow } from '../../hero/hero-resolve.js'
import { projectDeviceRow } from '../../hero/hero-row.js'
import { ClimateControlStatusSchema } from '../../../capabilities/climate-control.cap.js'
import { climateShadeOf } from '../climate-shade.js'
import { projectDeviceTile } from '../project-device-tile.js'
import { buildFixture, TILE_FIXTURES, type TileFixture } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }

const thermostat = (mode: string, action: string | null, online = true): TileFixture => ({
  label: `${mode} ${action}`,
  type: DeviceType.Climate,
  role: null,
  caps: ['climate-control'],
  features: [],
  online,
  slices: {
    'climate-control': {
      mode,
      action,
      availableModes: ['off', 'heat', 'cool', 'auto'],
      fanMode: '',
      availableFanModes: [],
      preset: '',
      availablePresets: [],
      target: 19,
      targetHigh: null,
      targetLow: null,
      targetHumidity: null,
      currentTemp: 20.9,
      currentHumidity: null,
      swingVertical: null,
      swingHorizontal: null,
      lastFetchedAt: 1,
    },
  },
})

/** What the page and the row read off the wire. */
const wireLit = (f: TileFixture) => {
  const draft = buildFixture(f)
  return {
    model: resolveHeroModel(draft, frameworkCatalogLookup).lit,
    row: resolveHeroRow(projectDeviceRow(draft), frameworkCatalogLookup).lit,
  }
}

describe('the hero model and its row carry the lit of the tile', () => {
  it('for every kind of device', () => {
    expect(TILE_FIXTURES.some((f) => projectDeviceTile(buildFixture(f), ctx).lit === true)).toBe(
      true,
    )
    for (const f of TILE_FIXTURES) {
      const { lit } = projectDeviceTile(buildFixture(f), ctx)
      expect(wireLit(f), f.label).toEqual({ model: lit, row: lit })
    }
  })

  it('a thermostat that waits is on and not lit; one that heats or does not say is lit', () => {
    expect(buildFixture(thermostat('heat', 'idle')).state).toBe('on')
    expect(wireLit(thermostat('heat', 'idle'))).toEqual({ model: false, row: false })
    expect(wireLit(thermostat('heat', 'heating'))).toEqual({ model: true, row: true })
    expect(wireLit(thermostat('heat', null))).toEqual({ model: true, row: true })
    expect(wireLit(thermostat('heat', 'heating', false))).toEqual({ model: false, row: false })
  })
})

describe('climateShadeOf: a card that holds the status draws the device as its tile does', () => {
  it('in every mode, whatever it reports it is doing', () => {
    for (const mode of ['off', 'heat', 'cool', 'auto', 'heat_cool', 'dry', 'fan_only'])
      for (const action of ['heating', 'cooling', 'idle', 'drying', 'fan', 'off', null]) {
        const f = thermostat(mode, action)
        const { tone, lit } = projectDeviceTile(buildFixture(f), ctx)
        const status = ClimateControlStatusSchema.parse(f.slices['climate-control'])
        expect(climateShadeOf(status, null), f.label).toEqual({ tone, lit })
      }
  })
})
