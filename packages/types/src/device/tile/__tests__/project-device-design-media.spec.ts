/**
 * The controls of a media player in S and Row (planning#1539): volume and mute are the last to leave,
 * then play / pause, then previous / next. Every other kind keeps its own order.
 */
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import {
  WIDGET_MAX_NODES,
  WidgetDesignSchema,
  type WidgetNode,
  type WidgetSizeClass,
  widgetNodeChildren,
} from '../../../schemas/widget-design.js'
import { DeviceFeature, DeviceType } from '../../device-type.js'
import { projectDeviceDesign, type DeviceDesignResult } from '../project-device-design.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import type { TileChoice } from '../tile-choice.js'
import { resolveControlCall } from '../tile-sources.js'
import { buildFixture, TILE_FIXTURES, type TileFixture } from './tile-fixtures.js'

const lookup = frameworkCatalogLookup('en')
const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }

const MUTE = 'commands.row.volume.mute'
const PREVIOUS = 'commands.row.playback.previous'
const NEXT = 'commands.row.playback.next'
const PRIMARY = 'tile.primary'
const VOLUME = 'controls.extra.level'

const EVERYTHING = [
  DeviceFeature.MediaPlayerPower,
  DeviceFeature.MediaPlayerVolume,
  DeviceFeature.MediaPlayerMute,
  DeviceFeature.MediaPlayerNext,
  DeviceFeature.MediaPlayerPrevious,
]

function player(
  features: readonly string[] = EVERYTHING,
  over: Record<string, unknown> = {},
): TileFixture {
  return {
    label: 'player',
    type: DeviceType.MediaPlayer,
    role: null,
    caps: ['media-player'],
    features: [...features],
    slices: {
      'media-player': {
        state: 'playing',
        stateSource: 'reported',
        assumedFields: [],
        keys: [],
        volumeLevel: 30,
        isMuted: false,
        muteReadback: true,
        source: '',
        availableSources: [],
        sources: [],
        currentMedia: { type: 'music', title: 'Song' },
        position: null,
        duration: null,
        shuffle: false,
        repeat: 'off',
        positionUpdatedAt: null,
        contentId: null,
        idleReason: null,
        lastChangedAt: 1,
        ...over,
      },
    },
  }
}

function designOf(f: TileFixture, choice?: TileChoice, canActuate = true): DeviceDesignResult {
  const model = buildFixture(f)
  const tile = resolveDeviceTile(
    projectDeviceTile(model, { ...ctx, ...(choice === undefined ? {} : { choice }) }),
    lookup,
  )
  const result = projectDeviceDesign({
    deviceId: 7,
    detail: projectDeviceDetail(model, tile, lookup),
    wired: new Set(),
    partIds: [],
    lookup,
    canActuate,
  })
  expect(WidgetDesignSchema.safeParse(result.design).success).toBe(true)
  return result
}

function walk(node: WidgetNode): readonly WidgetNode[] {
  return [node, ...widgetNodeChildren(node).flatMap(walk)]
}
function nodes(result: DeviceDesignResult, size: WidgetSizeClass): readonly WidgetNode[] {
  const tree = result.design.sizes[size]
  if (tree === undefined) throw new Error(size)
  return walk(tree)
}

interface Rank {
  readonly bind: string
  readonly rank: number | 'keep' | 'none'
}
/** The controls of a size in the order they are drawn, each with what decides when it leaves. */
function ranks(result: DeviceDesignResult, size: WidgetSizeClass): readonly Rank[] {
  return nodes(result, size).flatMap((n): readonly Rank[] =>
    n.kind === 'button' || n.kind === 'controls'
      ? [{ bind: n.bind ?? '', rank: n.keep === true ? 'keep' : (n.priority ?? 'none') }]
      : [],
  )
}

describe('a media player with every control', () => {
  it('Row: volume and mute are never dropped, then play / pause, then previous / next', () => {
    expect(ranks(designOf(player()), 'row')).toEqual([
      { bind: PREVIOUS, rank: 2 },
      { bind: PRIMARY, rank: 1 },
      { bind: NEXT, rank: 2 },
      { bind: VOLUME, rank: 'keep' },
      { bind: MUTE, rank: 'keep' },
    ])
  })

  it('Row: every control sits in the action slot', () => {
    for (const node of nodes(designOf(player()), 'row'))
      if (node.kind === 'button' || node.kind === 'controls') expect(node.slot).toBe('action')
  })

  it('S: the same order by priority numbers, nothing kept', () => {
    expect(ranks(designOf(player()), 's')).toEqual([
      { bind: PREVIOUS, rank: 4 },
      { bind: PRIMARY, rank: 3 },
      { bind: NEXT, rank: 4 },
      { bind: VOLUME, rank: 1 },
      { bind: MUTE, rank: 2 },
    ])
  })

  it('S: the volume reading leaves before the volume and the mute, the state never does', () => {
    const small = nodes(designOf(player()), 's')
    const reading = small.find((n) => n.kind === 'value')
    expect(reading?.priority).toBeGreaterThan(2)
    expect(small.find((n) => n.kind === 'text' && n.bind === 'tile.stateText')?.keep).toBe(true)
  })

  it('fits the node budget and draws nothing new in M and L', () => {
    const result = designOf(player())
    for (const size of ['s', 'row'] as const)
      expect(nodes(result, size).length, size).toBeLessThanOrEqual(WIDGET_MAX_NODES)
    for (const size of ['m', 'l'] as const)
      expect(ranks(result, size).map((r) => r.bind)).toEqual([PRIMARY, VOLUME])
  })

  it('does not change with what is playing: the same design muted, unmuted, or with no readback', () => {
    const base = designOf(player())
    expect(designOf(player(EVERYTHING, { isMuted: true, state: 'paused' }))).toEqual(base)
    expect(designOf(player(EVERYTHING, { muteReadback: false, isMuted: null }))).toEqual(base)
  })
})

describe('a media player that lacks some of them', () => {
  it('without volume: mute, play and skip keep their order', () => {
    const r = designOf(player(EVERYTHING.filter((f) => f !== DeviceFeature.MediaPlayerVolume)))
    expect(ranks(r, 'row')).toEqual([
      { bind: PREVIOUS, rank: 2 },
      { bind: PRIMARY, rank: 1 },
      { bind: NEXT, rank: 2 },
      { bind: MUTE, rank: 'keep' },
    ])
    expect(ranks(r, 's').map((x) => x.bind)).toEqual([PREVIOUS, PRIMARY, NEXT, MUTE])
  })

  it('with power alone: only the primary', () => {
    const r = designOf(player([DeviceFeature.MediaPlayerPower]))
    expect(ranks(r, 'row')).toEqual([{ bind: PRIMARY, rank: 1 }])
    expect(ranks(r, 's')).toEqual([{ bind: PRIMARY, rank: 3 }])
  })

  it('a caller who may only look gets none', () => {
    for (const size of ['s', 'row'] as const)
      expect(ranks(designOf(player(), undefined, false), size)).toEqual([])
  })
})

describe('the stored tile choice still wins (planning#1420)', () => {
  it('a tile without the volume draws neither the volume nor its mute', () => {
    const r = designOf(player(), { secondaryControls: [] })
    for (const size of ['s', 'row'] as const)
      expect(ranks(r, size).map((x) => x.bind)).toEqual([PREVIOUS, PRIMARY, NEXT])
  })

  it('a tile that chose the volume keeps it, and a chosen primary is the bound one', () => {
    const r = designOf(player(), { primaryControl: 'turnOn', secondaryControls: ['setLevel'] })
    expect(ranks(r, 'row')).toEqual(ranks(designOf(player()), 'row'))
  })
})

describe('the mute button runs', () => {
  const press = (over: Record<string, unknown>, value: string | undefined) =>
    resolveControlCall(buildFixture(player(EVERYTHING, over)), 'volume.mute', value)

  it('carries the toggle word, and the hub flips the mute it reads now', () => {
    expect(designOf(player()).commands['row.volume.mute']).toEqual({
      ref: { kind: 'device', deviceId: 7 },
      action: 'control:volume.mute',
      operand: { kind: 'text', value: 'toggle' },
    })
    expect(press({ isMuted: false }, 'toggle')).toMatchObject({
      ok: true,
      call: { method: 'setMute', args: { muted: true } },
    })
    expect(press({ isMuted: true }, 'toggle')).toMatchObject({
      ok: true,
      call: { method: 'setMute', args: { muted: false } },
    })
  })

  it('a mute without readback stays a momentary key', () => {
    expect(press({ muteReadback: false, isMuted: true }, 'toggle')).toMatchObject({
      ok: true,
      call: { method: 'setMute', args: { muted: true } },
    })
  })

  it('an app that sends a button without its operand flips it too; another word is refused', () => {
    expect(press({ isMuted: true }, undefined)).toMatchObject({
      ok: true,
      call: { method: 'setMute', args: { muted: false } },
    })
    expect(press({}, 'maybe')).toEqual({ ok: false, reason: 'invalid-value' })
  })
})

describe('another kind with a stepper is unchanged', () => {
  it('a light keeps its primary and drops its stepper first', () => {
    const light = TILE_FIXTURES.find((f) => f.label === 'light on')
    if (light === undefined) throw new Error('fixture')
    for (const size of ['s', 'row'] as const)
      expect(ranks(designOf(light), size), size).toEqual([
        { bind: PRIMARY, rank: 'keep' },
        { bind: VOLUME, rank: 10 },
      ])
  })
})
