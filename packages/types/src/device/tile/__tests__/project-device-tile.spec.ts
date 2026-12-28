import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceFeature, DeviceType } from '../../device-type.js'
import { buildHeroModel } from '../../hero/build-hero-model.js'
import { tileIdentityOf } from '../tile-identity.js'
import {
  projectDeviceTile,
  projectLinkedActionTile,
  resolveDeviceTile,
} from '../project-device-tile.js'
import { DeviceTileSchema } from '../tile-schema.js'
import { resolveTileCall } from '../tile-sources.js'
import { buildFixture, TILE_FIXTURES, type TileFixture } from './tile-fixtures.js'

const ctx = {
  ref: { kind: 'device', deviceId: 7 } as const,
  authority: 7,
  at: 5,
  talk: false,
}
const project = (label: string) => {
  const f = TILE_FIXTURES.find((x) => x.label === label)
  if (f === undefined) throw new Error(label)
  const model = buildFixture(f)
  return { model, tile: projectDeviceTile(model, ctx) }
}

describe('tile activity (planning#1399)', () => {
  const END = 1_700_000_900_000
  const running = (patch: object = {}, level: number | null = 0.4) => {
    const f = TILE_FIXTURES.find((x) => x.label === 'light on')
    if (f === undefined) throw new Error('fixture')
    const base = buildFixture(f)
    const model = {
      ...base,
      state: 'running' as const,
      sideTiles: {
        left: [],
        right: [
          {
            label: { key: 'k', en: 'Ends' },
            value: { key: 'v', en: '15 min' },
            at: END,
          },
        ],
      },
      scene: { ...base.scene, level },
      ...patch,
    }
    return projectDeviceTile(model, ctx)
  }

  it('a running device carries when it ends and how far it is, and survives the wire schema', () => {
    const tile = running()
    expect(tile.activity).toEqual({ running: true, endsAt: END, progress: 0.4 })
    const wire = resolveDeviceTile(tile, frameworkCatalogLookup('en'))
    expect(DeviceTileSchema.parse(wire).activity).toEqual({
      running: true,
      endsAt: END,
      progress: 0.4,
    })
  })

  it('a level of 0 or an unknown level leaves progress absent', () => {
    for (const level of [0, null]) {
      const base = running()
      const tile = running({}, level)
      expect(base.activity?.progress).toBe(0.4)
      expect(tile.activity).toEqual({ running: true, endsAt: END })
      expect('progress' in (tile.activity ?? {})).toBe(false)
    }
  })

  it('a hero that says running with no end clock (a moving cover) is no job', () => {
    const base = running()
    const f = TILE_FIXTURES.find((x) => x.label === 'light on')
    if (f === undefined) throw new Error('fixture')
    const model = buildFixture(f)
    const tile = projectDeviceTile(
      { ...model, state: 'running', sideTiles: { left: [], right: [] } },
      ctx,
    )
    expect(base.activity).toBeDefined()
    expect(tile.activity).toBeUndefined()
  })

  it('a device that is not running has no activity at all', () => {
    expect(project('light on').tile.activity).toBeUndefined()
    expect('activity' in project('light on').tile).toBe(false)
  })
})

describe('projectDeviceTile', () => {
  it('a light is on with a turn-off primary and a level', () => {
    const { tile } = project('light on')
    expect(tile).toMatchObject({
      kind: 'light',
      state: 'on',
      glyph: 'light.light',
      guarded: false,
    })
    expect(tile.primary).toMatchObject({
      id: 'turnOff',
      confirm: null,
      needsInput: false,
      local: false,
    })
    expect(tile.secondary).toEqual([{ type: 'level', value: 40, step: 1, unit: '%' }])
  })

  it('a lock that is jammed says retry, and it is guarded', () => {
    const { tile } = project('lock jammed')
    expect(tile).toMatchObject({
      kind: 'lock',
      state: 'jammed',
      guarded: true,
      tone: 'danger',
    })
    expect(tile.primary?.id).toBe('retry')
  })

  it('a locked lock unlocks only behind its confirmation', () => {
    expect(project('lock locked').tile.primary).toMatchObject({
      id: 'unlock',
      confirm: 'unlock',
    })
  })

  it('a caller who may not act sees a read-only tile, not a broken one', () => {
    const { tile } = project('lock locked, read-only')
    expect(tile.primary).toBeNull()
    expect(tile.primaryGated).toBe(true)
  })

  it('an offline device has no primary and no secondary', () => {
    const { tile } = project('lock offline')
    expect(tile).toMatchObject({
      state: 'offline',
      primary: null,
      secondary: [],
    })
  })

  it('a garage opens behind its own confirmation; a window has no partial state', () => {
    expect(project('cover garage closed').tile.primary).toMatchObject({
      id: 'open',
      confirm: 'garage-open',
    })
    expect(project('cover garage closed').tile.guarded).toBe(true)
    expect(project('cover shutter partial').tile.state).toBe('partial')
    expect(project('cover shutter partial').tile.guarded).toBe(false)
    expect(project('cover window opening').tile.state).toBe('moving')
  })

  it('an alarm that wants a code asks the client to open the app', () => {
    const { tile } = project('alarm armed away, code required')
    expect(tile.primary).toMatchObject({
      id: 'disarm',
      needsInput: true,
      confirm: 'disarm',
    })
    expect(tile.secondary).toEqual([])
  })

  it('an alarm offers its modes, disarmed first', () => {
    const modes = project('alarm disarmed').tile.secondary[0]
    expect(modes?.type === 'modes' && modes.options.map((o) => o.value)).toEqual([
      'home',
      'away',
      'night',
    ])
  })

  it('the admin hero and the tile agree on tone and animation', () => {
    for (const f of TILE_FIXTURES) {
      const model = buildFixture(f)
      const tile = projectDeviceTile(model, ctx)
      if (model.tileState === undefined || model.state === 'offline') continue
      expect([f.label, model.look.tone, model.look.animation]).toEqual([
        f.label,
        tile.tone,
        tile.animation,
      ])
    }
  })

  it('every fixture projects to a tile the schema accepts', () => {
    for (const f of TILE_FIXTURES) {
      const wire = resolveDeviceTile(
        projectDeviceTile(buildFixture(f), ctx),
        frameworkCatalogLookup('it'),
      )
      expect(DeviceTileSchema.safeParse(wire).success, f.label).toBe(true)
    }
  })
})

describe('resolveTileCall', () => {
  const identityOf = (
    label: string,
    f: TileFixture | undefined = TILE_FIXTURES.find((x) => x.label === label),
  ) => (f === undefined ? tileIdentityOf('generic', null) : tileIdentityOf(f.type, f.role))

  it('an action the model does not offer now is stale', () => {
    const { model } = project('lock locked')
    expect(resolveTileCall(model, identityOf('lock locked'), 'lock', undefined)).toEqual({
      ok: false,
      reason: 'stale',
    })
  })

  it('an offered action resolves to the model own call and its confirmation', () => {
    const { model } = project('lock locked')
    expect(resolveTileCall(model, identityOf('lock locked'), 'unlock', undefined)).toMatchObject({
      ok: true,
      call: { cap: 'lock-control', method: 'unlock' },
      confirm: 'unlock',
    })
  })

  it('a hidden control is never resolved', () => {
    const { model } = project('lock locked, read-only')
    expect(
      resolveTileCall(model, identityOf('lock locked, read-only'), 'unlock', undefined),
    ).toEqual({ ok: false, reason: 'stale' })
  })

  it('a value is snapped to the step and refused outside the range', () => {
    const { model } = project('light on')
    const id = identityOf('light on')
    expect(resolveTileCall(model, id, 'setLevel', 55.4)).toMatchObject({
      ok: true,
      call: { cap: 'brightness', args: { level: 55 } },
    })
    expect(resolveTileCall(model, id, 'setLevel', 140)).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
    expect(resolveTileCall(model, id, 'setLevel', 'x')).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
  })

  it('an alarm mode resolves to an arm action or the disarm', () => {
    const { model } = project('alarm disarmed')
    const id = identityOf('alarm disarmed')
    expect(resolveTileCall(model, id, 'setMode', 'away')).toMatchObject({
      ok: true,
      call: { method: 'arm', args: { mode: 'away' } },
    })
    expect(resolveTileCall(model, id, 'setMode', 'disarmed')).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
  })
})

describe('golden wire tiles', () => {
  const golden: readonly { label: string; tile: unknown }[] = JSON.parse(
    fs.readFileSync(new URL('../tile-wire-golden.json', import.meta.url), 'utf8'),
  )
  it('holds one tile per fixture', () => {
    expect(golden.map((g) => g.label)).toEqual(TILE_FIXTURES.map((f) => f.label))
  })
  it.each(TILE_FIXTURES.map((f) => [f.label, f] as const))('%s', (label, f) => {
    const wire = resolveDeviceTile(
      projectDeviceTile(buildFixture(f), ctx),
      frameworkCatalogLookup('it'),
    )
    expect(JSON.parse(JSON.stringify(wire))).toEqual(golden.find((g) => g.label === label)?.tile)
  })
})

describe('projectLinkedActionTile', () => {
  const tile = projectLinkedActionTile({
    actionId: 'a-light',
    name: 'Lights',
    needsInput: true,
    cameraId: 10,
    at: 5,
  })

  it('is a ready scene under the camera that runs on one tap', () => {
    expect(tile).toMatchObject({
      ref: { kind: 'action', actionId: 'a-light' },
      authority: 10,
      kind: 'action',
      role: 'scene',
      state: 'ready',
      glyph: 'action.scene',
      guarded: false,
      primary: { id: 'run', needsInput: true, local: false },
    })
  })

  it('is a valid wire tile in the caller language', () => {
    const wire = resolveDeviceTile(tile, frameworkCatalogLookup('it'))
    expect(DeviceTileSchema.safeParse(wire).success).toBe(true)
    expect(wire.stateText.text).toBe('Pronto')
    expect(wire.primary?.label.text).toBe('Esegui')
  })
})

describe('tile remote flag (planning#1416)', () => {
  const mediaStatus = {
    state: 'idle',
    volume: 30,
    muted: false,
    currentMedia: null,
    position: null,
    duration: null,
    shuffle: null,
    repeat: null,
    positionUpdatedAt: null,
    contentId: null,
    idleReason: null,
    lastChangedAt: 0,
  }
  const tvTile = (remoteCommands: number | null, gated: readonly string[] = []) => {
    const model = buildHeroModel({
      device: { id: 7, type: DeviceType.MediaPlayer, role: null, name: 'TV', online: true },
      caps: ['media-player', 'remote'],
      features: [DeviceFeature.MediaPlayerVolume],
      slices: { 'media-player': mediaStatus },
      now: 1_700_000_000_000,
      remoteCommands,
      access: { canActuate: true },
    })
    return projectDeviceTile({ ...model, gated: [...model.gated, ...gated] }, ctx)
  }

  it('is true when the hero carries remote.open, and survives resolve and the schema', () => {
    const tile = tvTile(3)
    expect(tile.remote).toBe(true)
    const wire = resolveDeviceTile(tile, frameworkCatalogLookup('en'))
    expect(DeviceTileSchema.parse(JSON.parse(JSON.stringify(wire))).remote).toBe(true)
  })

  it('is absent without commands, when the part is gated, and for a device with no remote', () => {
    expect('remote' in tvTile(0)).toBe(false)
    // null = the commands count is unknown: the hero offers the remote, so the tile does too
    expect(tvTile(null).remote).toBe(true)
    expect('remote' in tvTile(3, ['remote'])).toBe(false)
    expect('remote' in project('light on').tile).toBe(false)
  })
})

describe('a number of a tile in the language of who reads it', () => {
  const inLanguage = (language: 'en' | 'it', label: string, over: Partial<TileFixture>) => {
    const base = TILE_FIXTURES.find((x) => x.label === 'light on')
    if (base === undefined) throw new Error('fixture')
    const model = buildFixture({ ...base, label, features: [], role: null, ...over })
    const tile = projectDeviceTile(model, ctx)
    const { stateText, value } = resolveDeviceTile(tile, frameworkCatalogLookup(language))
    return [stateText.text, value?.text ?? ''].join(' | ')
  }
  const SENSOR: Partial<TileFixture> = {
    type: DeviceType.Sensor,
    caps: ['temperature-sensor'],
    slices: { 'temperature-sensor': { temperature: 21.4, lastFetchedAt: 0 } },
  }

  it('has its own decimal sign beside a unit too', () => {
    expect(inLanguage('en', 'temperature', SENSOR)).toContain('21.4')
    const italian = inLanguage('it', 'temperature', SENSOR)
    expect(italian).toContain('21,4')
    expect(italian).not.toMatch(/\d\.\d/)
  })
})
