import { describe, expect, it } from 'vitest'
import { heroEnglish } from '../../hero/hero-draft.js'
import {
  applyChoiceToHero,
  projectDeviceTile,
  staleTileChoiceKeys,
  tileChoiceOptions,
} from '../project-device-tile.js'
import { applyTileChoicePatch, type TileChoice } from '../tile-choice.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const model = (label: string) => {
  const f = TILE_FIXTURES.find((x) => x.label === label)
  if (f === undefined) throw new Error(label)
  return buildFixture(f)
}
const tile = (label: string, choice?: TileChoice) =>
  projectDeviceTile(model(label), { ...ctx, ...(choice === undefined ? {} : { choice }) })

describe('tile choice (planning#1420)', () => {
  it('absent choice is the automatic tile', () => {
    expect(tile('light on', {})).toEqual(tile('light on'))
  })

  it('a chosen value replaces the value the tile leads with', () => {
    const auto = tile('light on')
    expect(auto.value).toBeNull()
    const chosen = tile('light on', { primaryValue: 'control:setLevel' })
    expect(chosen.value === null ? null : heroEnglish(chosen.value)).toBe('40%')
  })

  it('secondary controls follow the choice; [] is none; unknown ids fall back to automatic', () => {
    expect(tile('light on').secondary.map((s) => s.type)).toEqual(['level'])
    expect(tile('light on', { secondaryControls: [] }).secondary).toEqual([])
    expect(tile('light on', { secondaryControls: ['setSpeed'] })).toEqual(tile('light on'))
  })

  it('a chosen primary of another group replaces the automatic one and keeps its guard', () => {
    const auto = tile('alarm disarmed')
    const chosen = tile('alarm disarmed', { primaryControl: 'armHome' })
    expect(auto.primary?.id).not.toBe('armHome')
    expect(chosen.primary?.id).toBe('armHome')
    expect(chosen.primary?.confirm).toBeNull()
  })

  it('a chosen toggle never fights the state: the same group keeps the automatic flip', () => {
    expect(tile('light on', { primaryControl: 'turnOn' }).primary?.id).toBe('turnOff')
    expect(tile('switch off', { primaryControl: 'turnOn' }).primary?.id).toBe('turnOn')
  })

  it('a read-only caller is shown no chosen action', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'lock locked, read-only')
    if (f === undefined) throw new Error('fixture')
    const t = projectDeviceTile(buildFixture(f), { ...ctx, choice: { primaryControl: 'lock' } })
    expect(t.primary).toBeNull()
  })

  it('names the stored keys the device does not offer, and leaves the tile automatic', () => {
    const bad: TileChoice = { primaryValue: 'measurement:humidity', primaryControl: 'dock' }
    expect(staleTileChoiceKeys(model('light on'), bad)).toEqual(['measurement:humidity', 'dock'])
    expect(tile('light on', bad)).toEqual(tile('light on'))
  })

  it('serves candidates and the automatic pick', () => {
    const o = tileChoiceOptions(model('light on'), ctx, null)
    expect(o.values.map((v) => v.key)).toContain('control:setLevel')
    expect(o.controls.map((c) => [c.id, c.kind])).toEqual([
      ['turnOn', 'toggle'],
      ['setLevel', 'stepper'],
    ])
    expect(o.automatic.primaryControl?.id).toBe('turnOn')
    expect(o.automatic.secondaryControls).toEqual(['setLevel'])
  })

  it('a patch sets, replaces and resets each field on its own', () => {
    const a = applyTileChoicePatch(null, { primaryValue: 'x', secondaryControls: ['setLevel'] })
    expect(a).toEqual({ primaryValue: 'x', secondaryControls: ['setLevel'] })
    expect(applyTileChoicePatch(a, { primaryValue: null })).toEqual({
      secondaryControls: ['setLevel'],
    })
    expect(applyTileChoicePatch(a, { primaryValue: null, secondaryControls: null })).toBeNull()
  })

  it('the hero leads with the chosen measurement', () => {
    const m = model('light on')
    expect(applyChoiceToHero(m, { primaryValue: 'measurement:nope' })).toBe(m)
  })
})

describe('the server-internal choice methods', () => {
  it('are not on the router access map: only deviceTiles checks the caller and the device', async () => {
    const { METHOD_ACCESS_MAP } = await import('../../../generated/method-access-map.js')
    expect(METHOD_ACCESS_MAP['heroLayout.getTileChoiceOptions']).toBeUndefined()
    expect(METHOD_ACCESS_MAP['deviceManager.setTileChoice']).toBeUndefined()
    expect(METHOD_ACCESS_MAP['deviceTiles.setTileChoice']?.role).toBe('admin')
    expect(METHOD_ACCESS_MAP['deviceTiles.getTileChoice']?.role).toBe('admin')
  })
})
