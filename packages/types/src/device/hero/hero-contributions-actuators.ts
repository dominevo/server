/**
 * What the moving and dimming caps add to a hero (D1023): a light's brightness
 * and colour, a cover, a valve and a humidifier. Moving a cover or a valve is
 * an ACTION the person presses, never a toggle that fires by itself; a slice
 * that does not parse reads `unknown`, never closed or off (D315/D393).
 */
import { BrightnessStatusSchema } from '../../capabilities/brightness.cap.js'
import { ColorStatusSchema } from '../../capabilities/color.cap.js'
import { CoverStatusSchema } from '../../capabilities/cover.cap.js'
import { HumidifierStatusSchema } from '../../capabilities/humidifier.cap.js'
import { ValveStatusSchema } from '../../capabilities/valve.cap.js'
import { coverAsksBeforeMoving } from '../cover-asks.js'
import { DeviceFeature } from '../device-type.js'
import { LIGHT_HUE_PRESET_DEGREES, LIGHT_WHITE_PRESET_MIRED } from '../light-color.js'
import {
  action,
  asAction,
  contribution,
  fact,
  joinText,
  reading,
  row,
  type HeroContribution,
} from './hero-contribution-kit.js'
import type { HeroContext, HeroFragment } from './hero-fragment.js'
import type { HeroAction, HeroConfirm, HeroControl } from './hero-model.js'
import type { HeroSceneMode } from './hero-scene.js'
import type { HeroState } from './hero-state.js'
import { type Draft, type HeroPhrase, heroPhrase, heroValue } from './hero-draft.js'
const has = (ctx: HeroContext, f: DeviceFeature): boolean => ctx.features.includes(f)
const pct = (n: number): HeroPhrase => heroValue(`${Math.round(n)}%`)

// ── brightness ─────────────────────────────────────────────────────────────

const brightnessContribution = contribution('brightness', BrightnessStatusSchema, (slice) => {
  const level = slice?.level ?? null
  return {
    // The switch says on / off when the light has one; a dimmer alone reads from its level.
    ...(level === null ? {} : { reading: reading('brightness', level > 0 ? 'on' : 'off') }),
    ...(level === null
      ? {}
      : {
          facts: [fact('level', 'sun-dim', pct(level), level > 0 ? 'primary' : 'muted')],
          scene: { level: level / 100 },
          tiles: {
            left: [
              {
                id: 'brightness.level',
                label: heroPhrase('actuators.brightness.tiles.left.label.else', 'Brightness'),
                value: pct(level),
              },
            ],
          },
        }),
    rows: [
      row(
        'brightness',
        'sun-dim',
        level === null
          ? null
          : heroPhrase('actuators.brightness.rows.else', 'Brightness {level}%', {
              level: String(Math.round(level)),
            }),
        [
          {
            kind: 'slider',
            id: 'brightness.level',
            label: heroPhrase('actuators.brightness.rows.label', 'Brightness'),
            value: level,
            min: 0,
            max: 100,
            step: 1,
            unit: '%',
            call: { cap: 'brightness', method: 'setBrightness', args: {} },
            valueArg: 'level',
          },
        ],
      ),
    ],
  }
})

// ── color ──────────────────────────────────────────────────────────────────

/**
 * Preset colours as actions: `setColor` takes a nested `{ mode, … }` argument, which a
 * hero action carries (D1023). Only the modes the bulb declares are offered, each a
 * valid `setColor` input; a bulb that declares none is shown, not set.
 */
const WHITE_PRESETS = [
  {
    id: 'color.warm',
    label: heroPhrase('actuators.color.warm', 'Warm white'),
    icon: 'sun',
    mired: LIGHT_WHITE_PRESET_MIRED['color.warm'],
  },
  {
    id: 'color.neutral',
    label: heroPhrase('actuators.color.neutral', 'Neutral white'),
    icon: 'lightbulb',
    mired: LIGHT_WHITE_PRESET_MIRED['color.neutral'],
  },
  {
    id: 'color.cool',
    label: heroPhrase('actuators.color.cool', 'Cool white'),
    icon: 'snowflake',
    mired: LIGHT_WHITE_PRESET_MIRED['color.cool'],
  },
] as const

const HUE_PRESETS = [
  {
    id: 'color.red',
    label: heroPhrase('actuators.color.red', 'Red'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.red'],
  },
  {
    id: 'color.amber',
    label: heroPhrase('actuators.color.amber', 'Amber'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.amber'],
  },
  {
    id: 'color.green',
    label: heroPhrase('actuators.color.green', 'Green'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.green'],
  },
  {
    id: 'color.cyan',
    label: heroPhrase('actuators.color.cyan', 'Cyan'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.cyan'],
  },
  {
    id: 'color.blue',
    label: heroPhrase('actuators.color.blue', 'Blue'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.blue'],
  },
  {
    id: 'color.purple',
    label: heroPhrase('actuators.color.purple', 'Purple'),
    hue: LIGHT_HUE_PRESET_DEGREES['color.purple'],
  },
] as const

function colorControls(
  ctx: HeroContext,
  current: { readonly s: number; readonly v: number } | null,
): Draft<HeroControl>[] {
  const controls: Draft<HeroControl>[] = []
  if (has(ctx, DeviceFeature.LightColorMired)) {
    for (const p of WHITE_PRESETS) {
      controls.push(
        asAction(
          action(p.id, p.label, p.icon, 'color', 'setColor', {
            color: { mode: 'mired', colorTemperature: p.mired },
          }),
        ),
      )
    }
  }
  if (has(ctx, DeviceFeature.LightColorHsv)) {
    const s = current?.s ?? 100
    const v = current?.v ?? 100
    for (const p of HUE_PRESETS) {
      controls.push(
        asAction(
          action(p.id, p.label, 'palette', 'color', 'setColor', {
            color: { mode: 'hsv', hsv: { h: p.hue, s, v } },
          }),
        ),
      )
    }
  }
  return controls
}

const colorContribution = contribution('color', ColorStatusSchema, (slice, ctx) => {
  let words: HeroPhrase | null = null
  if (slice !== undefined) {
    if (
      slice.mode === 'mired' &&
      slice.colorTemperature !== undefined &&
      slice.colorTemperature > 0
    ) {
      const kelvin = Math.round(1_000_000 / slice.colorTemperature)
      words = heroValue(`${kelvin} K`)
    } else if (slice.mode === 'rgb' && slice.rgb !== undefined) {
      const c = `RGB ${slice.rgb.r}, ${slice.rgb.g}, ${slice.rgb.b}`
      words = heroValue(c)
    } else if (slice.mode === 'hsv' && slice.hsv !== undefined) {
      words = heroPhrase('actuators.color.hsv', 'Hue {h}°', {
        h: String(Math.round(slice.hsv.h)),
      })
    }
  }
  return {
    ...(words === null ? {} : { facts: [fact('reading', 'palette', words)] }),
    rows: [
      row(
        'color',
        'palette',
        words,
        colorControls(ctx, slice?.mode === 'hsv' && slice.hsv !== undefined ? slice.hsv : null),
      ),
    ],
  }
})

// ── cover & valve (the same lifecycle) ─────────────────────────────────────

type TravelState = 'open' | 'opening' | 'closing' | 'closed' | 'stopped'

interface TravelWords {
  readonly state: HeroState
  readonly title: HeroPhrase
  readonly mode: HeroSceneMode | null
}

function travelWords(state: TravelState, position: number | null): TravelWords {
  const partial = position !== null && position > 0 && position < 100
  const at = position === null ? null : Math.round(position)
  switch (state) {
    case 'open':
      return {
        state: 'on',
        title: partial
          ? heroPhrase('actuators.travelWords.title.open.partial', '{at}% open', { at: String(at) })
          : heroPhrase('actuators.travelWords.title.open', 'Open'),
        mode: 'open',
      }
    case 'closed':
      return {
        state: 'off',
        title: heroPhrase('actuators.travelWords.title.closed', 'Closed'),
        mode: 'closed',
      }
    case 'opening':
      return {
        state: 'running',
        title: heroPhrase('actuators.travelWords.title.opening', 'Opening'),
        mode: 'open',
      }
    case 'closing':
      return {
        state: 'running',
        title: heroPhrase('actuators.travelWords.title.closing', 'Closing'),
        mode: 'closed',
      }
    case 'stopped':
      return {
        state: 'idle',
        title:
          at === null
            ? heroPhrase('actuators.travelWords.title.stopped.at', 'Stopped')
            : heroPhrase('actuators.travelWords.title.stopped', 'Stopped at {at}%', {
                at: String(at),
              }),
        mode: position === null ? null : position > 0 ? 'open' : 'closed',
      }
  }
}

interface TravelSurface {
  readonly cap: 'cover' | 'valve'
  readonly rowId: 'cover' | 'valve'
  readonly source: 'cover' | 'valve'
  readonly stoppable: boolean
  readonly positionable: boolean
  /** What a movement asks before it runs; `null` = it just runs. */
  readonly confirm: HeroConfirm | null
}

/** Open / stop / close are actions; the one that makes sense next carries the emphasis. */
function travelActions(
  s: TravelSurface,
  state: TravelState | undefined,
  moving: boolean,
): Draft<HeroAction>[] {
  const emphasis = (wanted: boolean): 'primary' | 'normal' => (wanted ? 'primary' : 'normal')
  const open = action(
    `${s.cap}.open`,
    heroPhrase('actuators.travelActions.open', 'Open'),
    'arrow-up',
    s.cap,
    'open',
    {},
    emphasis(state === 'closed' || state === 'closing'),
    s.confirm,
  )
  const stop = action(
    `${s.cap}.stop`,
    heroPhrase('actuators.travelActions.stop', 'Stop'),
    'square',
    s.cap,
    'stop',
    {},
    emphasis(moving),
  )
  const close = action(
    `${s.cap}.close`,
    heroPhrase('actuators.travelActions.close', 'Close'),
    'arrow-down',
    s.cap,
    'close',
    {},
    emphasis(state === 'open' || state === 'opening'),
    s.confirm,
  )
  return s.stoppable || moving ? [open, stop, close] : [open, close]
}

function positionSlider(s: TravelSurface, position: number | null): Draft<HeroControl> {
  return {
    kind: 'slider',
    id: `${s.cap}.position`,
    label: heroPhrase('actuators.positionSlider.label', 'Position'),
    value: position,
    min: 0,
    max: 100,
    step: 1,
    unit: '%',
    call: { cap: s.cap, method: 'setPosition', args: {} },
    valueArg: 'position',
    ...(s.confirm === null ? {} : { confirm: s.confirm }),
  }
}

/**
 * The tile state of a cover or a valve: moving while it travels, `partial` while it sits between
 * the ends (a valve has no `partial`: the tile reads it as open).
 */
function travelTileState(
  s: TravelSurface,
  state: TravelState,
  position: number | null,
): { readonly kind: 'cover' | 'valve'; readonly state: string } {
  const kind = s.cap
  if (state === 'opening' || state === 'closing') return { kind, state: 'moving' }
  if (state === 'closed') return { kind, state: 'closed' }
  const between = position !== null && position > 0 && position < 100
  if (state === 'stopped') {
    return {
      kind,
      state: position === 0 ? 'closed' : between || position === null ? 'partial' : 'open',
    }
  }
  return { kind, state: between ? 'partial' : 'open' }
}

function travelFragment(
  s: TravelSurface,
  state: TravelState | undefined,
  position: number | null,
  tilt: number | null,
  ctx: HeroContext,
): HeroFragment {
  if (state === undefined) {
    return {
      reading: reading(s.source, 'unknown'),
      rows: [row(s.rowId, 'arrow-up', null, travelActions(s, undefined, false).map(asAction))],
    }
  }
  const words = travelWords(state, position)
  const moving = state === 'opening' || state === 'closing'
  const controls: Draft<HeroControl>[] = travelActions(s, state, moving).map(asAction)
  if (position !== null || s.positionable) controls.push(positionSlider(s, position))
  if (s.cap === 'cover' && (tilt !== null || has(ctx, DeviceFeature.CoverTilt))) {
    controls.push({
      kind: 'slider',
      id: 'cover.tilt',
      label: heroPhrase('actuators.travelFragment.label.cover', 'Tilt'),
      value: tilt,
      min: 0,
      max: 100,
      step: 1,
      unit: '%',
      call: { cap: 'cover', method: 'setTiltPosition', args: {} },
      valueArg: 'tiltPosition',
      ...(s.confirm === null ? {} : { confirm: s.confirm }),
    })
  }
  return {
    reading: reading(s.source, words.state, false, words.title),
    tileState: travelTileState(s, state, position),
    ...(position === null ? {} : { facts: [fact('level', 'arrow-up-down', pct(position))] }),
    ...(position === null
      ? {}
      : {
          tiles: {
            left: [
              {
                id: 'opening',
                label: heroPhrase('actuators.travelFragment.tiles.left.label.else', 'Opening'),
                value: pct(position),
              },
            ],
          },
        }),
    scene: {
      ...(words.mode === null ? {} : { mode: words.mode }),
      ...(position === null ? {} : { level: position / 100 }),
    },
    rows: [
      row(
        s.rowId,
        'arrow-up-down',
        joinText([words.title, position !== null && state !== 'open' ? pct(position) : null]),
        controls,
      ),
    ],
  }
}

const coverContribution = contribution('cover', CoverStatusSchema, (slice, ctx) =>
  travelFragment(
    {
      cap: 'cover',
      rowId: 'cover',
      source: 'cover',
      stoppable: has(ctx, DeviceFeature.CoverStoppable),
      positionable: has(ctx, DeviceFeature.CoverPositionable),
      confirm: coverAsksBeforeMoving(ctx.role) ? 'press' : null,
    },
    slice?.state,
    slice?.position ?? null,
    slice?.tiltPosition ?? null,
    ctx,
  ),
)

const valveContribution = contribution('valve', ValveStatusSchema, (slice, ctx) =>
  travelFragment(
    {
      cap: 'valve',
      rowId: 'valve',
      source: 'valve',
      stoppable: false,
      positionable: has(ctx, DeviceFeature.ValvePositionable),
      confirm: null,
    },
    slice?.state,
    slice?.position ?? null,
    null,
    ctx,
  ),
)

// ── humidifier ─────────────────────────────────────────────────────────────

const humidifierContribution = contribution('humidifier', HumidifierStatusSchema, (slice) => {
  if (slice === undefined) return { reading: reading('humidifier', 'unknown') }
  const action_ = slice.action
  let state: HeroState = 'off'
  let title = heroPhrase('actuators.humidifier.title', 'Off')
  if (slice.on) {
    if (action_ === 'humidifying') {
      state = 'running'
      title = heroPhrase('actuators.humidifier.on.humidifying', 'Humidifying')
    } else if (action_ === 'drying') {
      state = 'running'
      title = heroPhrase('actuators.humidifier.on.drying', 'Drying')
    } else if (action_ === 'idle') {
      state = 'idle'
      title = heroPhrase('actuators.humidifier.on.idle', 'Idle')
    } else {
      state = 'on'
      title = heroPhrase('actuators.humidifier.on', 'On')
    }
  }
  const controls: Draft<HeroControl>[] = [
    {
      kind: 'toggle',
      id: 'humidifier.power',
      label: heroPhrase('actuators.humidifier.controls.label', 'Power'),
      on: slice.on,
      turnOn: action(
        'humidifier.on',
        heroPhrase('actuators.humidifier.controls.turnOn', 'Turn on'),
        'power',
        'humidifier',
        'setOn',
        {
          on: true,
        },
      ),
      turnOff: action(
        'humidifier.off',
        heroPhrase('actuators.humidifier.controls.turnOff', 'Turn off'),
        'power-off',
        'humidifier',
        'setOn',
        { on: false },
      ),
    },
  ]
  if (slice.targetHumidity !== null) {
    controls.push({
      kind: 'slider',
      id: 'humidifier.target',
      label: heroPhrase('actuators.humidifier.label.else', 'Target'),
      value: slice.targetHumidity,
      min: slice.minHumidity ?? 0,
      max: slice.maxHumidity ?? 100,
      step: 1,
      unit: '%',
      call: { cap: 'humidifier', method: 'setTargetHumidity', args: {} },
      valueArg: 'humidity',
    })
  }
  if (slice.availableModes.length > 0) {
    controls.push({
      kind: 'picker',
      id: 'humidifier.mode',
      label: heroPhrase('actuators.humidifier.modeControl.label', 'Mode'),
      current: slice.mode,
      options: [...slice.availableModes],
      call: { cap: 'humidifier', method: 'setMode', args: {} },
      valueArg: 'mode',
    })
  }
  const now = slice.currentHumidity
  return {
    reading: reading('humidifier', state, false, title),
    ...(now === null ? {} : { facts: [fact('level', 'droplets', pct(now), 'info')] }),
    ...(slice.targetHumidity === null
      ? {}
      : {
          tiles: {
            right: [
              {
                id: 'humidifier.target',
                label: heroPhrase('actuators.humidifier.tiles.right.label.else', 'Target'),
                value: pct(slice.targetHumidity),
              },
            ],
          },
        }),
    ...(now === null ? {} : { scene: { level: now / 100 } }),
    rows: [
      row(
        'humidifier',
        'droplets',
        joinText([title, slice.mode === null ? null : heroValue(slice.mode)]),
        controls,
      ),
    ],
  }
})

export const ACTUATORS_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  brightness: brightnessContribution,
  color: colorContribution,
  cover: coverContribution,
  valve: valveContribution,
  humidifier: humidifierContribution,
}
