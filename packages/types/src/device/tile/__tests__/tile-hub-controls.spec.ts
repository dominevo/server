import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceFeature, DeviceType } from '../../device-type.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { DeviceTileSchema, type DeviceTileDraft } from '../tile-schema.js'
import { TILE_KINDS, TILE_KIND_ACCENT, TILE_KIND_DISPLAY_ORDER } from '../tile-vocabulary.js'
import { cameraControlToneOf } from '../tile-look.js'
import { buildFixture, NOW, TILE_FIXTURES, type TileFixture } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }

function tileOf(
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown>,
  o: Partial<TileFixture> = {},
  choice: Parameters<typeof projectDeviceTile>[1]['choice'] = null,
): DeviceTileDraft {
  const f: TileFixture = { label: 'x', type, role: null, caps, features: [], slices, ...o }
  return projectDeviceTile(buildFixture(f), { ...ctx, choice })
}

const lock = (state: string) => ({ 'lock-control': { state, lastChangedAt: NOW } })
const unitIds = (t: DeviceTileDraft) => (t.rowActions ?? []).map((u) => u.id)
const actionIds = (t: DeviceTileDraft) =>
  (t.rowActions ?? []).flatMap((u) =>
    u.parts.flatMap((p) =>
      p.type === 'action' && p.command.via === 'run' ? [p.command.action] : [],
    ),
  )

const LIGHT = ['switch', 'brightness']
const lightOn = {
  switch: { on: true, lastChangedAt: 1 },
  brightness: { level: 40, lastChangedAt: 1 },
}

describe('the accent and the display order (planning#1414)', () => {
  it('every kind has an accent and a place in the display order, once', () => {
    expect(Object.keys(TILE_KIND_ACCENT).sort()).toEqual([...TILE_KINDS].sort())
    expect([...TILE_KIND_DISPLAY_ORDER].sort()).toEqual([...TILE_KINDS].sort())
    expect(new Set(TILE_KIND_DISPLAY_ORDER).size).toBe(TILE_KINDS.length)
  })
  it('a lock is secured when locked and exposed when not, any other kind keeps its own', () => {
    expect(tileOf(DeviceType.Lock, ['lock-control'], lock('locked')).accent).toBe('secured')
    expect(tileOf(DeviceType.Lock, ['lock-control'], lock('unlocked')).accent).toBe('exposed')
    expect(tileOf(DeviceType.Lock, ['lock-control'], lock('jammed')).accent).toBe('exposed')
    expect(tileOf(DeviceType.Light, LIGHT, lightOn).accent).toBe('lighting')
  })
})

describe('a lit tile (planning#1422, B)', () => {
  it('a light that is on is lit, in its state tone, and a light that is off is not', () => {
    const on = tileOf(DeviceType.Light, LIGHT, lightOn)
    expect(on.lit).toBe(true)
    expect(on.tone).not.toBe('muted')
    expect(tileOf(DeviceType.Light, LIGHT, { switch: { on: false, lastChangedAt: 1 } }).lit).toBe(
      false,
    )
  })
  it('an unknown or an offline device is never lit, a reading never is', () => {
    expect(tileOf(DeviceType.Light, LIGHT, {}).lit).toBe(false)
    expect(tileOf(DeviceType.Light, LIGHT, lightOn, { online: false }).lit).toBe(false)
    const f = TILE_FIXTURES.find((x) => x.label === 'air quality poor')
    if (f === undefined) throw new Error('fixture')
    expect(projectDeviceTile(buildFixture(f), ctx).lit).toBe(false)
  })
})

describe('the opposite, the toggle mark and the units (planning#1414)', () => {
  it('the primary of an on/off device is a toggle and names its opposite', () => {
    const t = tileOf(DeviceType.Light, LIGHT, lightOn)
    expect(t.primary).toMatchObject({ id: 'turnOff', opposite: 'turnOn' })
    expect(t.primaryToggle).toBe(true)
  })
  it('a lock and a cover name their opposites and are no toggle', () => {
    const l = tileOf(DeviceType.Lock, ['lock-control'], lock('locked'))
    expect(l.primary).toMatchObject({ id: 'unlock', opposite: 'lock' })
    expect(l.primaryToggle).toBeUndefined()
  })
  it('a level and a speed say they are percentages, a position says which end is open', () => {
    const t = tileOf(DeviceType.Light, LIGHT, lightOn)
    expect(t.secondary[0]).toMatchObject({ type: 'level', unit: '%' })
    const f = TILE_FIXTURES.find((x) => x.label === 'cover shutter partial')
    if (f === undefined) throw new Error('fixture')
    const c = projectDeviceTile(buildFixture(f), ctx)
    expect(c.secondary.find((s) => s.type === 'position')).toMatchObject({
      openValue: 100,
      closedValue: 0,
    })
  })
})

describe('an unknown state offers both directions (planning#1465)', () => {
  it('a light offers on and off side by side, and primary stays null', () => {
    const t = tileOf(DeviceType.Light, LIGHT, {})
    expect(t.state).toBe('unknown')
    expect(t.primary).toBeNull()
    expect(t.pair?.map((a) => a.id)).toEqual(['turnOn', 'turnOff'])
    expect(t.primaryToggle).toBeUndefined()
  })
  it('a lock offers lock and unlock, unlock confirms', () => {
    const t = tileOf(DeviceType.Lock, ['lock-control'], lock('unknown'))
    expect(t.primary).toBeNull()
    expect(t.pair?.map((a) => [a.id, a.confirm])).toEqual([
      ['lock', null],
      ['unlock', 'unlock'],
    ])
  })
  it('a cover offers open, stop and close', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'cover shutter partial')
    if (f === undefined) throw new Error('fixture')
    const t = projectDeviceTile(
      buildFixture({
        ...f,
        slices: {
          cover: { state: 'unknown', position: null, tiltPosition: null, lastChangedAt: 0 },
        },
      }),
      ctx,
    )
    expect(t.state).toBe('unknown')
    expect(t.pair?.map((a) => a.id)).toEqual(expect.arrayContaining(['open', 'close']))
    expect(t.primary).toBeNull()
  })
  it('an offline device stays without commands, and a known state has no pair', () => {
    const off = tileOf(DeviceType.Lock, ['lock-control'], lock('locked'), { online: false })
    expect(off.pair).toBeUndefined()
    expect(off.rowActions).toBeUndefined()
    expect(tileOf(DeviceType.Light, LIGHT, lightOn).pair).toBeUndefined()
  })
  it('a chosen primary control only orders the pair, it never narrows it', () => {
    const slice = (state: string) => ({
      'vacuum-control': {
        state,
        batteryLevel: 64,
        fanSpeed: 'turbo',
        availableFanSpeeds: ['quiet', 'turbo'],
        progress: 40,
        errorCode: null,
        errorLabel: null,
        lastChangedAt: 0,
      },
    })
    const plain = tileOf(DeviceType.Vacuum, ['vacuum-control'], slice('unknown'))
    const chosen = tileOf(
      DeviceType.Vacuum,
      ['vacuum-control'],
      slice('unknown'),
      {},
      { primaryControl: 'dock' },
    )
    expect(plain.pair?.map((a) => a.id)).toEqual(['start', 'dock'])
    expect(chosen.primary).toBeNull()
    expect(chosen.pair?.map((a) => a.id)).toEqual(['dock', 'start'])
  })
})

describe('the row actions (planning#1422, D)', () => {
  it('a light leads with on / off, then the brightness block', () => {
    const t = tileOf(DeviceType.Light, LIGHT, lightOn)
    expect(unitIds(t)).toEqual(['turnOn', 'setLevel'])
    const stepper = t.rowActions?.[1]?.parts[0]
    expect(stepper).toMatchObject({ type: 'stepper', value: 40, unit: '%', step: 10 })
  })
  it('an unknown light shows both directions in its first unit', () => {
    const t = tileOf(DeviceType.Light, LIGHT, {})
    expect(t.rowActions?.[0]?.parts.map((p) => p.type)).toEqual(['action', 'action'])
    expect(actionIds(t).slice(0, 2)).toEqual(['turnOn', 'turnOff'])
  })
  it('a cover is one unit that is never dropped: open, stop, close', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'cover shutter partial')
    if (f === undefined) throw new Error('fixture')
    const t = projectDeviceTile(buildFixture(f), ctx)
    expect(t.rowActions).toHaveLength(1)
    expect(t.rowActions?.[0]?.keep).toBe(true)
    expect(actionIds(t)).toEqual(['open', 'stop', 'close'])
  })
  it('every action has a label and an icon, and a lock confirms its unlock', () => {
    const t = tileOf(DeviceType.Lock, ['lock-control'], lock('locked'))
    const first = t.rowActions?.[0]?.parts[0]
    expect(first).toMatchObject({
      type: 'action',
      command: { via: 'run', action: 'unlock' },
      confirm: 'unlock',
    })
    expect(first?.type === 'action' && first.icon).toBeTruthy()
  })
  it('a disarmed alarm offers its arm modes, an armed one offers to disarm', () => {
    const slice = (state: string) => ({
      'alarm-panel': {
        state,
        availableModes: ['home', 'away', 'night'],
        codeRequired: false,
        lastChangedAt: NOW,
      },
    })
    expect(actionIds(tileOf(DeviceType.AlarmPanel, ['alarm-panel'], slice('disarmed')))).toEqual([
      'armAway',
      'armHome',
      'armNight',
    ])
    expect(actionIds(tileOf(DeviceType.AlarmPanel, ['alarm-panel'], slice('armed_away')))).toEqual([
      'disarm',
    ])
  })
  it('a fan carries speed and oscillation', () => {
    const t = tileOf(DeviceType.Fan, ['fan-control', 'switch'], {
      switch: { on: true, lastChangedAt: 1 },
      'fan-control': {
        speed: 60,
        preset: 'Nature',
        availablePresets: ['Normal', 'Nature'],
        direction: null,
        oscillating: true,
        lastChangedAt: 0,
      },
    })
    expect(unitIds(t)).toEqual(['turnOn', 'setSpeed', 'oscillation'])
    expect(t.rowActions?.[2]?.parts[0]).toMatchObject({ type: 'toggle', on: true })
  })
  it('a vacuum keeps start/pause and dock together, never dropped', () => {
    const t = tileOf(DeviceType.Vacuum, ['vacuum-control'], {
      'vacuum-control': {
        state: 'cleaning',
        batteryLevel: 64,
        fanSpeed: 'turbo',
        availableFanSpeeds: ['quiet', 'turbo'],
        progress: 40,
        errorCode: null,
        errorLabel: null,
        lastChangedAt: 0,
      },
    })
    expect(t.rowActions).toHaveLength(1)
    expect(t.rowActions?.[0]?.keep).toBe(true)
    expect(actionIds(t)).toEqual(['pause', 'dock'])
  })
  describe('a robot whose command is not the one its state leads with (planning#1422)', () => {
    const vacuumIn = (state: string, choice: { primaryControl: string } | null = null) =>
      tileOf(
        DeviceType.Vacuum,
        ['vacuum-control'],
        {
          'vacuum-control': {
            state,
            batteryLevel: 64,
            fanSpeed: 'turbo',
            availableFanSpeeds: ['quiet', 'turbo'],
            progress: null,
            errorCode: null,
            errorLabel: null,
            lastChangedAt: 0,
          },
        },
        {},
        choice,
      )
    it('a paused vacuum resumes from its tile and its row', () => {
      const t = vacuumIn('paused')
      expect(t.primary?.id).toBe('resume')
      expect(actionIds(t)).toEqual(['resume', 'dock'])
    })
    it('a paused mower resumes from its tile and its row', () => {
      const t = tileOf(DeviceType.LawnMower, ['lawn-mower-control'], {
        'lawn-mower-control': {
          activity: 'paused',
          batteryLevel: 64,
          progress: null,
          currentCode: null,
          currentCodeLabel: null,
          severity: 'info',
          lastChangedAt: 0,
        },
      })
      expect(t.primary?.id).toBe('resume')
      expect(actionIds(t)).toEqual(['resume', 'dock'])
    })
    it('a returning vacuum offers Pause on its row, and leads with it once Start and pause is chosen', () => {
      expect(vacuumIn('returning').primary).toBeNull()
      expect(actionIds(vacuumIn('returning'))).toEqual(['pause'])
      const chosen = vacuumIn('returning', { primaryControl: 'start' })
      expect(chosen.primary?.id).toBe('pause')
      expect(actionIds(chosen)).toEqual(['pause'])
    })
    it('the other states keep their actions', () => {
      expect(actionIds(vacuumIn('docked'))).toEqual(['start'])
      expect(actionIds(vacuumIn('cleaning'))).toEqual(['pause', 'dock'])
      expect(actionIds(vacuumIn('idle'))).toEqual(['start', 'dock'])
    })
  })
  it('a media player leads with the volume block and its mute, then play, then skip', () => {
    const t = tileOf(
      DeviceType.MediaPlayer,
      ['media-player'],
      {
        'media-player': {
          state: 'playing',
          stateSource: 'reported',
          assumedFields: [],
          keys: [],
          volumeLevel: 30,
          isMuted: false,
          source: '',
          availableSources: [],
          sources: [],
          currentMedia: { type: 'music', title: 'Song' },
          position: 65000,
          duration: 240000,
          shuffle: false,
          repeat: 'all',
          positionUpdatedAt: NOW - 5000,
          contentId: null,
          idleReason: null,
          lastChangedAt: 1,
        },
      },
      {
        features: [
          DeviceFeature.MediaPlayerPower,
          DeviceFeature.MediaPlayerVolume,
          DeviceFeature.MediaPlayerMute,
          DeviceFeature.MediaPlayerNext,
          DeviceFeature.MediaPlayerPrevious,
        ],
      },
    )
    expect(unitIds(t)[0]).toBe('setLevel')
    expect(t.rowActions?.[0]?.parts.map((p) => p.type)[0]).toBe('stepper')
    expect(t.rowActions?.[0]?.parts).toHaveLength(2)
    expect(unitIds(t)).toEqual(['setLevel', 'play', 'skip'])
  })
  it('a sensor has none', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'air quality poor')
    if (f === undefined) throw new Error('fixture')
    expect(projectDeviceTile(buildFixture(f), ctx).rowActions).toBeUndefined()
  })
  it('the stored choice leads: a chosen secondary control moves its unit first', () => {
    const t = tileOf(DeviceType.Light, LIGHT, lightOn, {}, { secondaryControls: ['setLevel'] })
    expect(unitIds(t)).toEqual(['setLevel', 'turnOn'])
  })
  it('survives the wire schema, resolved in the caller language', () => {
    const t = tileOf(DeviceType.Lock, ['lock-control'], lock('unknown'))
    const wire = resolveDeviceTile(t, frameworkCatalogLookup('it'))
    const parsed = DeviceTileSchema.parse(JSON.parse(JSON.stringify(wire)))
    expect(parsed.pair).toHaveLength(2)
    expect(parsed.rowActions?.[0]?.parts.length).toBeGreaterThan(0)
  })
})

describe('a jammed lock offers both directions in its row (planning#1540)', () => {
  const lockTile = (state: string) => tileOf(DeviceType.Lock, ['lock-control'], lock(state))
  const partsOf = (t: DeviceTileDraft) =>
    (t.rowActions ?? []).map((u) =>
      u.parts.map((p) =>
        p.type === 'action' && p.command.via === 'run' ? [p.command.action, p.confirm] : [p.type],
      ),
    )

  it('lock and unlock side by side in one unit, unlock asks first', () => {
    expect(partsOf(lockTile('jammed'))).toEqual([
      [
        ['lock', null],
        ['unlock', 'unlock'],
      ],
    ])
    expect(unitIds(lockTile('jammed'))).toEqual(['lock'])
  })

  it('the compact tile stays as it was: retry is its primary and it carries no pair', () => {
    const t = lockTile('jammed')
    expect(t.primary).toMatchObject({ id: 'retry', confirm: null })
    expect(t).not.toHaveProperty('pair')
    expect(resolveDeviceTile(t, frameworkCatalogLookup('en'))).not.toHaveProperty('pair')
  })

  it('locked, unlocked, moving and unknown are unchanged', () => {
    expect(partsOf(lockTile('locked'))).toEqual([[['unlock', 'unlock']]])
    expect(partsOf(lockTile('unlocked'))).toEqual([[['lock', null]]])
    expect(partsOf(lockTile('locking'))).toEqual([])
    const unknown = lockTile('unknown')
    expect(partsOf(unknown)).toEqual([
      [
        ['lock', null],
        ['unlock', 'unlock'],
      ],
    ])
    expect(unknown.pair?.map((a) => a.id)).toEqual(['lock', 'unlock'])
  })

  it('a lock that takes one direction only gives that one', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'lock jammed')
    if (f === undefined) throw new Error('fixture')
    const model = buildFixture(f)
    const without = (id: string) =>
      projectDeviceTile(
        {
          ...model,
          rows: model.rows.map((r) => ({
            ...r,
            controls: r.controls.filter((c) => c.kind !== 'action' || c.action.id !== id),
          })),
        },
        ctx,
      )
    expect(partsOf(without('lock.lock'))).toEqual([[['unlock', 'unlock']]])
    expect(partsOf(without('lock.unlock'))).toEqual([[['lock', null]]])
  })
})

describe('the open-latch row action (planning#1422)', () => {
  it('asks for the same confirmation as unlock, in the row of a locked and an unlocked lock', () => {
    for (const state of ['locked', 'unlocked']) {
      const t = tileOf(DeviceType.Lock, ['lock-control'], lock(state), {
        features: [DeviceFeature.LockOpen],
      })
      const latch = t.rowActions?.find((u) => u.id === 'latch')?.parts[0]
      expect(latch).toMatchObject({
        type: 'action',
        command: { via: 'control', control: 'lock.open' },
      })
      expect(latch).toMatchObject({ confirm: 'unlock' })
    }
  })
})

describe('every row action has its own icon, never the generic one (planning#1422)', () => {
  const iconsOf = (t: DeviceTileDraft): string[] =>
    (t.rowActions ?? []).flatMap((u) =>
      u.parts.flatMap((p) => {
        switch (p.type) {
          case 'action':
          case 'choice':
            return [p.icon]
          case 'toggle':
            return [p.turnOn.icon, p.turnOff.icon]
          case 'stepper':
            return [p.minus.icon, p.plus.icon]
        }
      }),
    )
  const MEDIA = {
    'media-player': {
      state: 'playing',
      stateSource: 'reported',
      assumedFields: [],
      keys: [],
      volumeLevel: 30,
      isMuted: false,
      source: '',
      availableSources: [],
      sources: [],
      currentMedia: { type: 'music', title: 'Song' },
      position: 65000,
      duration: 240000,
      shuffle: false,
      repeat: 'all',
      positionUpdatedAt: NOW - 5000,
      contentId: null,
      idleReason: null,
      lastChangedAt: 1,
    },
  }
  it('the latch, mute, previous and next, the timed run and the climate mode', () => {
    const latch = tileOf(DeviceType.Lock, ['lock-control'], lock('locked'), {
      features: [DeviceFeature.LockOpen],
    })
    expect(iconsOf(latch)).toContain('door-open')
    const media = tileOf(DeviceType.MediaPlayer, ['media-player'], MEDIA, {
      features: [
        DeviceFeature.MediaPlayerPower,
        DeviceFeature.MediaPlayerVolume,
        DeviceFeature.MediaPlayerMute,
        DeviceFeature.MediaPlayerNext,
        DeviceFeature.MediaPlayerPrevious,
      ],
    })
    expect(iconsOf(media)).toEqual(
      expect.arrayContaining(['volume-x', 'skip-back', 'skip-forward']),
    )
    const run = tileOf(DeviceType.Switch, ['switch', 'timed-run'], {
      switch: { on: false, lastChangedAt: 1 },
      'timed-run': { activeUntil: null, requestedBy: null, quickRun: null, lastFetchedAt: 1 },
    })
    expect(iconsOf(run)).toContain('timer')
    for (const t of [latch, media, run]) expect(iconsOf(t)).not.toContain('sliders-horizontal')
  })
})

describe('one unit for the setpoint (planning#1422)', () => {
  it('the stepper of the row and the secondary of the tile name the same unit', () => {
    const t = tileOf(DeviceType.Climate, ['climate-control'], {
      'climate-control': {
        mode: 'heat',
        availableModes: ['off', 'heat', 'cool'],
        fanMode: 'auto',
        availableFanModes: ['auto'],
        preset: '',
        availablePresets: [],
        target: 22,
        targetHigh: null,
        targetLow: null,
        targetHumidity: null,
        currentTemp: 22.3,
        currentHumidity: 58,
        swingVertical: null,
        swingHorizontal: null,
        minTemp: 16,
        maxTemp: 30,
        tempStep: 1,
        lastFetchedAt: 1,
      },
    })
    const secondary = t.secondary.find((x) => x.type === 'setpoint')
    const stepper = t.rowActions
      ?.flatMap((u) => u.parts)
      .find(
        (p) =>
          p.type === 'stepper' && p.command.via === 'run' && p.command.action === 'setSetpoint',
      )
    expect(secondary).toBeDefined()
    expect(stepper).toBeDefined()
    expect(stepper?.type === 'stepper' ? stepper.unit : 'none').toBe(
      secondary?.type === 'setpoint' ? secondary.unit : 'missing',
    )
  })
})

describe('the tone of a camera control (planning#1414)', () => {
  it('follows the state word, never the raw word', () => {
    expect(cameraControlToneOf({ family: 'switch', state: 'on' })).not.toBe('muted')
    expect(cameraControlToneOf({ family: 'switch', state: null })).toBe('muted')
    expect(cameraControlToneOf({ family: 'lock', state: 'unlocked' })).not.toBe('muted')
  })

  it('a thermostat and a water heater read the tile table by their mode (planning#1524)', () => {
    const tone = (family: 'climate' | 'water-heater', state: string | null) =>
      cameraControlToneOf({ family, state })
    expect(tone('climate', 'off')).toBe('muted')
    expect(tone('climate', 'heat')).toBe('heat')
    expect(tone('climate', 'cool')).toBe('info')
    // Auto and heat/cool are amber whatever the device is doing, like its tile (planning#1422).
    expect(tone('climate', 'auto')).toBe('primary')
    expect(tone('climate', 'heat_cool')).toBe('primary')
    // A mode the table has no colour of its own for is running, not off: the tile's idle row.
    expect(tone('climate', 'dry')).toBe('muted')
    expect(tone('climate', 'fan_only')).toBe('muted')
    expect(tone('climate', null)).toBe('muted')
    expect(tone('water-heater', 'off')).toBe('muted')
    // Its mode says it is on, not that it heats: amber like any device that is on.
    expect(tone('water-heater', 'eco')).toBe('primary')
    expect(tone('water-heater', null)).toBe('muted')
    // With what it is doing known it takes the tile's tone; off and unknown stay muted.
    const heating = (state: string | null) =>
      cameraControlToneOf({ family: 'water-heater', state, activity: 'heat' })
    expect([heating('eco'), heating('off'), heating(null)]).toEqual(['heat', 'muted', 'muted'])
  })
})
