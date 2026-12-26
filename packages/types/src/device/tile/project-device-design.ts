/**
 * The design of ONE device at every level (S / M / L / Row, planning#1417): the hero model's tile and
 * detail, the kind's {@link LevelSpec} and the fields the device wires, turned into a `WidgetDesign`
 * plus the commands and controls its buttons bind.
 *
 * The design is STATE-FREE: what a design MAY change (when it does, `designVersion` changes) is the
 * structure and the words; what the device is doing now (state, value, a selection, which way the
 * primary flips) is never in it, it is bound, and the renderer reads it through the state reads it
 * already has:
 *   - `design.name`: the device's name.
 *   - `tile.stateText`, `tile.value`, `tile.icon`: the `device-tiles` source `tile`, one device
 *     (`deviceTiles.getTiles`). The icon follows the state, so it is a bind, never a literal.
 *   - `tile.primary`: the tile's own primary action (`id`, `label`, `confirm`, `needsInput`,
 *     `local`), which FLIPS with state (lock / unlock, on / off). The primary button is ONE button
 *     bound to it: it runs `deviceTiles.run` with `tile.primary.id`, or opens the device through
 *     `device.open` (with `tile.primary.confirm` as the `confirm` parameter) when it needs a
 *     confirmation, an input or runs locally; its label binds `tile.primary.label` and its icon
 *     `tile.primary.id` (the glyph is `LEVEL_ACTION_ICONS[id]`). A tile with no primary draws no
 *     button. A cover keeps its three fixed buttons (`commands.primary.cover.*`), which never flip.
 *     Those of a garage, a gate or a door open the device on their question, and its position is read only
 *     (`tile-confirm.ts`).
 *   - `tile.secondary.<type>.value` / `.current`: the current value of a tile slider / chips
 *     (`getTiles`), named by the control's `valueBind` / `selectedBind`.
 *   - A control of a detail row (toggle, slider, picker) carries NO value bind: the widget extension
 *     refreshes with `getTiles` and `readValues` only, and a detail control has no `readValues`
 *     path today. It is emitted without `valueBind` / `selectedBind` and the renderer draws a
 *     placeholder. There is no `detail.*` bind in any design.
 *   - A `slider` control in S, M and Row is drawn as - / + buttons: the renderer moves the value it
 *     reads by `buttonStep` (absent = `step`), clamps it to `min` / `max` and stamps it; no value
 *     read = the buttons are disabled. A `value` node whose bind reads null draws nothing, the
 *     separator of its row included.
 *   - `<readingId>`: a `device` source over a wired `(cap, path)` (`deviceTiles.readValues`).
 *   - `commands.<id>` / `controls.<id>`: the maps the same answer carries (state-free as well).
 *
 * Priority, `keep` and the Row slots are the contract of drawing it small: every droppable child of a
 * row / column / grid carries a `priority` (lower = more important, ties drop from the end) or `keep`
 * (never dropped); only a name ellipsizes. A media player has its own order in S and Row
 * ({@link MEDIA_SMALL}, {@link MEDIA_ROW}): its volume and mute are the last controls to leave.
 */

import { HISTORY_CATALOG } from '../../generated/history-catalog.js'
import { phraseText } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import {
  WIDGET_MAX_NODES,
  WIDGET_NODE_SINCE,
  WIDGET_RENDERER_VERSION,
  type WidgetDesign,
  type WidgetNode,
  type WidgetSizeClass,
  type WidgetSource,
  widgetNodeChildren,
} from '../../schemas/widget-design.js'
import type { IconKey } from '../icon-catalog.js'
import type { DetailControl, DetailOscillationAxis, DeviceDetail } from './detail-schema.js'
import { levelIcon } from './level-icons.js'
import {
  LEVEL_READINGS,
  type LevelGroup,
  type LevelReadingId,
  type LevelSpec,
  levelSpecOf,
} from './level-spec.js'
import {
  LEVEL_GROUP_LABELS,
  LEVEL_OPEN_LABEL,
  LEVEL_OSCILLATION_ANGLE_LABEL,
  LEVEL_OSCILLATION_FROM_LABEL,
  LEVEL_OSCILLATION_TO_LABEL,
  LEVEL_READING_LABELS,
  LEVEL_TOGGLE_OFF_LABEL,
  LEVEL_TOGGLE_ON_LABEL,
} from './level-words.js'
import { OSCILLATION_SINGLE_ID } from './oscillation-view.js'
import { controlAskOf, widgetMovesByNumber } from './tile-confirm.js'
import {
  DEVICE_DESIGN_LOOK,
  type DeviceDesignLook,
  type DeviceTile,
  type TileSecondary,
} from './tile-schema.js'
import { oscillationControlId } from './tile-sources.js'
import type { TileConfirm } from './tile-vocabulary.js'
import {
  WIDGET_COMMAND_OPEN_ACTION,
  type WidgetCommand,
  type WidgetControl,
} from './widget-control.js'

/** The spec of a role the table does not know. */
const FALLBACK_SPEC: LevelSpec = { headline: 'state', groups: [], primary: 'tile', extras: [] }

/** The key a `(cap, path)` pair travels under in a device's wired set. */
export function wiredKey(cap: string, path: string): string {
  return `${cap}/${path}`
}

/** The most the M level draws of the extras (a tile slider is a stepper in S, M and Row, a slider in L). */
const M_EXTRAS_MAX = 2
/** The most readings the Row's strip carries before the renderer's own drop. */
const ROW_SEGMENTS_MAX = 3
/** The children a `parts` list draws. */
const PARTS_LIMIT = 6
/** The most groups the M level draws after its extras. */
const M_GROUPS_MAX = 6
/**
 * The priority of the stepper in S and Row: the highest number of the level, so it drops first
 * (before any reading, and before the primary, which is `keep`). A media player is the exception.
 */
const STEPPER_PRIORITY = 10

/** What decides when a control leaves: a priority, or never. */
type Rank = { readonly priority: number } | { readonly keep: true }

interface ControlRanks {
  readonly primary: Rank
  readonly stepper: Rank
  readonly mute: Rank
  readonly skip: Rank
  /** The level written beside the state words. */
  readonly reading: Rank
}

/** S and Row of every kind but a media player, which alone draws `mute` and `skip` there. */
const DEFAULT_RANKS: ControlRanks = {
  primary: { keep: true },
  stepper: { priority: STEPPER_PRIORITY },
  mute: { priority: STEPPER_PRIORITY },
  skip: { priority: STEPPER_PRIORITY },
  reading: { priority: 1 },
}
/**
 * A media player in S (planning#1539): volume, mute, play / pause, previous / next, then the level in
 * words. Nothing is `keep`: small widgets and the Watch draw S too, and a control that cannot leave
 * would push the name or the state out.
 */
const MEDIA_SMALL: ControlRanks = {
  primary: { priority: 3 },
  stepper: { priority: 1 },
  mute: { priority: 2 },
  skip: { priority: 4 },
  reading: { priority: 5 },
}
/** A media player in Row: the volume and its mute never leave. */
const MEDIA_ROW: ControlRanks = {
  primary: { priority: 1 },
  stepper: { keep: true },
  mute: { keep: true },
  skip: { priority: 2 },
  reading: { priority: 1 },
}
/** What one - / + tap moves on a level or a position (their own `step` is 1). */
const BUTTON_STEP_PERCENT = 10
/** The reading units a word would only repeat (a count, a UV index). */
const SILENT_UNITS: readonly string[] = ['count', 'index']
/** Chips beyond this many options are a value, not a control. */
const CHIPS_OPTIONS_MAX = 4

export interface DeviceDesignInput {
  readonly deviceId: number
  readonly detail: DeviceDetail
  /** `wiredKey(cap, path)` of every field the device wires. */
  readonly wired: ReadonlySet<string>
  /** The ids of a composite's children (empty for a device that has none). */
  readonly partIds: readonly number[]
  readonly lookup: CatalogLookup
  /** The caller may act on the device; `false` draws no primary button (default `true`). */
  readonly canActuate?: boolean
}

export interface DeviceDesignResult {
  readonly design: WidgetDesign
  readonly commands: Readonly<Record<string, WidgetCommand>>
  readonly controls: Readonly<Record<string, WidgetControl>>
  /** How the design is filled when the device is lit (planning#1422); the same for every device. */
  readonly look: DeviceDesignLook
}

interface Reading {
  readonly id: LevelReadingId
  readonly label: string
  readonly source: WidgetSource
}
interface GroupOut {
  readonly header: string
  readonly readings: readonly Reading[]
}

const keep = { keep: true } as const
const text = (
  bind: string,
  props: Partial<Extract<WidgetNode, { kind: 'text' }>> = {},
): WidgetNode => ({
  kind: 'text',
  bind,
  ...props,
})
const literal = (
  value: string,
  props: Partial<Extract<WidgetNode, { kind: 'text' }>> = {},
): WidgetNode => ({ kind: 'text', text: value, ...props })

class Builder {
  readonly commands: Record<string, WidgetCommand> = {}
  readonly controls: Record<string, WidgetControl> = {}
  readonly sources: Record<string, WidgetSource> = {}
  readonly spec: LevelSpec
  readonly tile: DeviceTile

  constructor(private readonly input: DeviceDesignInput) {
    this.tile = input.detail.tile
    this.spec = levelSpecOf(this.tile.kind, this.tile.role) ?? FALLBACK_SPEC
  }

  private say(p: Parameters<typeof phraseText>[0]): string {
    return phraseText(p, this.input.lookup)
  }

  private ref(): WidgetCommand['ref'] {
    return { kind: 'device', deviceId: this.input.deviceId }
  }

  /** The groups whose readings the device wires, in the spec's order. */
  groups(skip: LevelReadingId | undefined): readonly GroupOut[] {
    const out: GroupOut[] = []
    for (const group of this.spec.groups) {
      const readings = this.readings(group, skip)
      if (readings.length === 0) continue
      out.push({ header: this.say(LEVEL_GROUP_LABELS[group.id]), readings })
    }
    return out
  }

  private readings(group: LevelGroup, skip: LevelReadingId | undefined): readonly Reading[] {
    const out: Reading[] = []
    for (const id of group.readings) {
      if (id === skip) continue
      const reading = LEVEL_READINGS[id]
      if (!this.input.wired.has(wiredKey(reading.cap, reading.path))) continue
      const unit = HISTORY_CATALOG[reading.cap]?.[reading.path]?.unit
      const label = this.say(LEVEL_READING_LABELS[reading.label])
      out.push({
        id,
        label,
        source: {
          key: id,
          kind: 'device',
          deviceId: this.input.deviceId,
          cap: reading.cap,
          path: reading.path,
          label: label.slice(0, 64),
          ...(unit !== undefined && !SILENT_UNITS.includes(unit) ? { format: { unit } } : {}),
        },
      })
    }
    return out
  }

  /** The command a tile action becomes: a plain run, or a deep link when a widget cannot do it. */
  private actionCommand(
    action: string,
    confirm: TileConfirm | null,
    needsInput: boolean,
    local: boolean,
  ): WidgetCommand {
    if (confirm !== null || needsInput || local) {
      return {
        ref: this.ref(),
        action: WIDGET_COMMAND_OPEN_ACTION,
        ...(confirm !== null ? { confirm } : {}),
      }
    }
    return { ref: this.ref(), action, ...(this.tile.guarded ? { guarded: true } : {}) }
  }

  /** The command of a detail action: it runs, or opens the device when the control asks first. */
  private controlCommand(control: Extract<DetailControl, { kind: 'action' }>): WidgetCommand {
    const { confirm, opensDevice } = controlAskOf(this.tile, control.id, control.confirm)
    return this.actionCommand(`control:${control.id}`, confirm, opensDevice, false)
  }

  /** A button over a command: the icon and the label of the action. */
  private button(id: string, command: WidgetCommand, icon: IconKey, label: string): WidgetNode {
    this.commands[id] = command
    return {
      kind: 'button',
      action: command.action === WIDGET_COMMAND_OPEN_ACTION ? 'device.open' : 'device.run',
      bind: `commands.${id}`,
      pad: 's',
      child: {
        kind: 'row',
        space: 'xs',
        align: 'center',
        children: [
          { kind: 'icon', key: levelIcon(icon), size: 'm', ...keep },
          literal(label, { size: 's', lines: 1, ...keep }),
        ],
      },
    }
  }

  /** The device's own page, for a control a level cannot draw. */
  private openButton(id: string): WidgetNode {
    return this.button(
      id,
      { ref: this.ref(), action: WIDGET_COMMAND_OPEN_ACTION },
      'chevron-right',
      this.say(LEVEL_OPEN_LABEL),
    )
  }

  /** The primary control: the tile's own, or a cover's open / stop / close. Never a slider. */
  primary(): readonly WidgetNode[] {
    if (this.spec.primary === 'none' || this.input.canActuate === false) return []
    if (this.spec.primary === 'cover') {
      const nodes: WidgetNode[] = []
      for (const row of this.input.detail.rows) {
        for (const control of row.controls) {
          if (control.kind !== 'action' || !COVER_ACTIONS.includes(control.id)) continue
          nodes.push(
            this.button(
              `primary.${control.id}`,
              this.controlCommand(control),
              control.icon,
              control.label.text,
            ),
          )
        }
      }
      if (nodes.length > 0) return nodes
    }
    return [this.tilePrimaryButton()]
  }

  /**
   * The tile's primary, state-free: one button bound to `tile.primary`, whose id, label and confirm
   * the renderer reads from the tile (they flip with the state). No entry in `commands`.
   */
  private tilePrimaryButton(): WidgetNode {
    return {
      kind: 'button',
      action: 'device.run',
      bind: 'tile.primary',
      pad: 's',
      child: {
        kind: 'row',
        space: 'xs',
        align: 'center',
        children: [
          { kind: 'icon', bind: 'tile.primary.id', size: 'm', ...keep },
          text('tile.primary.label', { size: 's', lines: 1, ...keep }),
        ],
      },
    }
  }

  /** The slider a tile's secondary becomes, or null for a secondary that is not a number. */
  private sliderOf(secondary: TileSecondary): SliderSpec | null {
    switch (secondary.type) {
      case 'level':
        return {
          action: 'setLevel',
          min: 0,
          max: 100,
          step: 1,
          unit: '%',
          buttonStep: BUTTON_STEP_PERCENT,
        }
      case 'speed':
        return {
          action: 'setSpeed',
          min: 0,
          max: 100,
          step: secondary.steps ? 100 / secondary.steps : 1,
          unit: '%',
        }
      case 'position':
        return {
          action: 'setPosition',
          min: 0,
          max: 100,
          step: 1,
          unit: '%',
          buttonStep: BUTTON_STEP_PERCENT,
        }
      case 'setpoint':
        return {
          action: 'setSetpoint',
          min: secondary.min,
          max: secondary.max,
          step: secondary.step,
          unit: secondary.unit,
        }
      case 'modes':
        return null
    }
  }

  /**
   * The control a slider secondary is, under `controls.extra.<type>` (the same at every level); none
   * for a device whose movement asks first ({@link widgetMovesByNumber}): {@link levelReading} shows
   * its value.
   */
  private sliderControl(secondary: TileSecondary, level: WidgetSizeClass): WidgetNode | null {
    const slider = this.sliderOf(secondary)
    if (slider === null || !widgetMovesByNumber(this.tile)) return null
    const id = `extra.${secondary.type}`
    this.controls[id] = {
      kind: 'slider',
      valueBind: `tile.secondary.${secondary.type}.value`,
      min: slider.min,
      max: slider.max,
      step: slider.step,
      ...(slider.buttonStep !== undefined ? { buttonStep: slider.buttonStep } : {}),
      unit: slider.unit,
      command: { ref: this.ref(), action: slider.action },
    }
    return { kind: 'controls', bind: `controls.${id}`, size: level === 'l' ? 'm' : 's' }
  }

  /** The first slider secondary the spec names and the tile carries: S and Row show it as a stepper. */
  private primarySlider(): TileSecondary | null {
    for (const extra of this.spec.extras) {
      if (extra === 'rows' || extra === 'oscillation') continue
      const secondary = this.tile.secondary.find((s) => s.type === extra)
      if (secondary !== undefined && this.sliderOf(secondary) !== null) return secondary
    }
    return null
  }

  /** The stepper of S and Row (the slider with - / + buttons); none for a caller who may not act. */
  stepper(level: 's' | 'row', rank: Rank): WidgetNode | null {
    if (this.input.canActuate === false) return null
    const secondary = this.primarySlider()
    if (secondary === null) return null
    const node = this.sliderControl(secondary, level)
    if (node === null) return null
    return {
      ...node,
      ...rank,
      ...(level === 'row' ? { slot: 'action' as const } : {}),
    }
  }

  /** When each control of S or Row leaves. */
  ranks(level: 's' | 'row'): ControlRanks {
    if (this.tile.kind !== 'media') return DEFAULT_RANKS
    return level === 's' ? MEDIA_SMALL : MEDIA_ROW
  }

  /**
   * The mute, previous and next of a media player for S and Row, those its detail offers. A tile
   * whose stored choice took the volume away takes its mute away too (planning#1420).
   */
  mediaButtons(): MediaButtons {
    if (this.tile.kind !== 'media' || this.input.canActuate === false) return NO_MEDIA_BUTTONS
    const offered = this.input.detail.rows.flatMap((row) => row.controls)
    const volumeTakenAway =
      offered.some((c) => c.id === 'volume.level') && this.primarySlider() === null
    const only = (id: string): DetailControl | undefined => offered.find((c) => c.id === id)
    const mute = volumeTakenAway ? undefined : only('volume.mute')
    return {
      previous: this.skipButton(only('playback.previous')),
      next: this.skipButton(only('playback.next')),
      // The word is `toggle` with or without a readback, so the design does not follow the state;
      // the hub flips the mute it reads, or sends the momentary key.
      mute:
        mute === undefined
          ? []
          : [
              this.button(
                `row.${mute.id}`,
                this.toggleCommand(mute.id),
                'volume-x',
                mute.label.text,
              ),
            ],
    }
  }

  private skipButton(control: DetailControl | undefined): readonly WidgetNode[] {
    if (control?.kind !== 'action') return []
    const node = this.rowControl(control, 's')
    return node === null ? [] : [node]
  }

  /**
   * The level's reading beside the state words (S and Row), and in place of a slider that is not
   * offered (M and L): bound to the tile's own value of the
   * slider, with its unit. Only when the headline is the state (a value headline already says it).
   */
  levelReading(): WidgetNode | null {
    if (this.spec.headline !== 'state') return null
    const secondary = this.primarySlider()
    const slider = secondary === null ? null : this.sliderOf(secondary)
    if (secondary === null || slider === null) return null
    return {
      kind: 'value',
      bind: `tile.secondary.${secondary.type}.value`,
      unit: slider.unit,
      size: 's',
      ink: 'muted',
    }
  }

  /** One extra control of the tile: a slider, chips, or the device's page. */
  private secondary(secondary: TileSecondary, level: WidgetSizeClass): WidgetNode | null {
    const id = `extra.${secondary.type}`
    const controls = (control: WidgetControl): WidgetNode => {
      this.controls[id] = control
      return { kind: 'controls', bind: `controls.${id}`, size: level === 'l' ? 'm' : 's' }
    }
    switch (secondary.type) {
      case 'level':
      case 'speed':
      case 'position':
      case 'setpoint':
        // A device that may not be moved by a number still says where it is.
        return widgetMovesByNumber(this.tile)
          ? this.sliderControl(secondary, level)
          : this.levelReading()
      case 'modes': {
        if (secondary.options.length > CHIPS_OPTIONS_MAX)
          return level === 'l' ? this.openButton(id) : null
        return controls({
          kind: 'chips',
          chips: secondary.options.map((option) => ({
            id: option.value,
            label: option.label.text,
            command: {
              ref: this.ref(),
              action: 'setMode',
              operand: { kind: 'text', value: option.value },
            },
          })),
          selectedBind: 'tile.secondary.modes.current',
        })
      }
    }
  }

  /** One control of a detail row, as a node a level can draw. */
  private rowControl(control: DetailControl, level: WidgetSizeClass): WidgetNode | null {
    const id = `row.${control.id}`
    const command = (operand?: WidgetCommand['operand']): WidgetCommand => ({
      ref: this.ref(),
      action: `control:${control.id}`,
      ...(operand !== undefined ? { operand } : {}),
    })
    const controls = (value: WidgetControl): WidgetNode => {
      this.controls[id] = value
      return { kind: 'controls', bind: `controls.${id}`, size: level === 'l' ? 'm' : 's' }
    }
    switch (control.kind) {
      case 'action':
        return this.button(id, this.controlCommand(control), control.icon, control.label.text)
      case 'toggle': {
        // A design is state-free, so it cannot know which way the toggle flips: it names both, with
        // the operands `resolveControlCall` takes. The control's own name stays beside its pair.
        const pair = controls({
          kind: 'buttons',
          buttons: [
            {
              id: `${control.id}.on`,
              label: this.say(LEVEL_TOGGLE_ON_LABEL),
              command: command({ kind: 'text', value: 'on' }),
            },
            {
              id: `${control.id}.off`,
              label: this.say(LEVEL_TOGGLE_OFF_LABEL),
              command: command({ kind: 'text', value: 'off' }),
            },
          ],
        })
        return {
          kind: 'row',
          space: 's',
          align: 'center',
          children: [
            literal(control.label.text, { size: 's', lines: 1, shrink: true, ...keep }),
            { kind: 'spacer', ...keep },
            { ...pair, ...keep },
          ],
        }
      }
      case 'slider':
        return level === 'l' && widgetMovesByNumber(this.tile)
          ? controls({
              kind: 'slider',
              min: control.min,
              max: control.max,
              step: control.step,
              unit: control.unit,
              command: command(),
            })
          : null
      case 'picker':
        if (control.options.length > CHIPS_OPTIONS_MAX)
          return level === 'l' ? this.openButton(id) : null
        return controls({
          kind: 'chips',
          chips: control.options.map((option) => ({
            id: option.value,
            label: option.label.text,
            command: command({ kind: 'text', value: option.value }),
          })),
        })
      case 'number':
      case 'text':
        return level === 'l' ? this.openButton(id) : null
    }
  }

  /**
   * A fan's oscillation (planning#1407). Which nodes exist depends on what the device HAS (an axis,
   * its limits, a sweep or an angle it reports), never on what it is doing: a design is state-free,
   * and an installed renderer may ignore `showIf`, so a missing capability leaves its nodes OUT.
   * Which group applies now is `showIf` over the tile mirror; a press on a group that does not
   * apply is refused `stale` by the hub, with no effect.
   */
  private oscillation(level: WidgetSizeClass): WidgetNode | null {
    // An offline device has no secondaries and no axes, so its extras are gone: no node either way.
    if (this.tile.state === 'offline') return null
    const axes = this.input.detail.oscillation ?? []
    const size = level === 'l' ? 'm' : 's'
    if (axes.length === 0) {
      const single = this.input.detail.rows
        .flatMap((r) => r.controls)
        .some((c) => c.kind === 'toggle' && c.id === OSCILLATION_SINGLE_ID)
      if (!single) return null
      this.controls['extra.oscillation'] = {
        kind: 'buttons',
        buttons: [
          {
            id: OSCILLATION_SINGLE_ID,
            icon: 'move-horizontal',
            command: this.toggleCommand(OSCILLATION_SINGLE_ID),
            selectedBind: 'tile.oscillation.on',
          },
        ],
      }
      return { kind: 'controls', bind: 'controls.extra.oscillation', size }
    }
    const toggles = axes
    if (level !== 'l') {
      if (toggles.length === 0) return null
      this.controls['extra.oscillation'] = {
        kind: 'buttons',
        buttons: toggles.map((a) => ({
          id: oscillationControlId(a.axis),
          icon: a.icon,
          command: this.toggleCommand(oscillationControlId(a.axis)),
          selectedBind: `tile.oscillation.${a.axis}.on`,
        })),
      }
      return { kind: 'controls', bind: 'controls.extra.oscillation', size }
    }
    const blocks = axes.map((a) => this.axisBlock(a))
    return blocks.length === 1 && blocks[0] !== undefined
      ? blocks[0]
      : { kind: 'column', space: 's', children: blocks }
  }

  private toggleCommand(controlId: string): WidgetCommand {
    return {
      ref: this.ref(),
      action: `control:${controlId}`,
      operand: { kind: 'text', value: 'toggle' },
    }
  }

  private axisBlock(a: DetailOscillationAxis): WidgetNode {
    const key = `osc.${a.axis}`
    const bind = `tile.oscillation.${a.axis}`
    const limitsKnown =
      a.min !== null && a.max !== null && a.step !== null && a.step > 0 && a.min < a.max
    const head: WidgetNode[] = [
      literal(a.label.text, { size: 's', lines: 1, shrink: true, ...keep }),
      { kind: 'spacer', ...keep },
    ]
    this.controls[`${key}.toggle`] = {
      kind: 'buttons',
      buttons: [
        {
          id: oscillationControlId(a.axis),
          icon: a.icon,
          command: this.toggleCommand(oscillationControlId(a.axis)),
          selectedBind: `${bind}.on`,
        },
      ],
    }
    head.push({ kind: 'controls', bind: `controls.${key}.toggle`, size: 'm', ...keep })
    const children: WidgetNode[] = [{ kind: 'row', space: 's', align: 'center', children: head }]
    const stepRow = (
      part: 'from' | 'to' | 'angle',
      word: Parameters<typeof phraseText>[0],
      field: string,
      minus: string,
      plus: string,
    ): WidgetNode => {
      const id = oscillationControlId(a.axis, part)
      const press = (dir: -1 | 1): WidgetCommand => ({
        ref: this.ref(),
        action: `control:${id}`,
        operand: { kind: 'step', value: dir },
      })
      this.controls[`${key}.${part}`] = {
        kind: 'stepper',
        minus: {
          id: `${id}.minus`,
          icon: 'minus',
          command: press(-1),
          enabledBind: `${bind}.can.${minus}`,
        },
        value: '—',
        valueBind: `${bind}.${field}`,
        plus: {
          id: `${id}.plus`,
          icon: 'plus',
          command: press(1),
          enabledBind: `${bind}.can.${plus}`,
        },
      }
      return {
        kind: 'row',
        space: 's',
        align: 'center',
        children: [
          literal(this.say(word), { size: 's', ink: 'muted', lines: 1, ...keep }),
          { kind: 'spacer', ...keep },
          { kind: 'controls', bind: `controls.${key}.${part}`, size: 'm', ...keep },
        ],
      }
    }
    if (limitsKnown) {
      this.controls[`${key}.spans`] = {
        kind: 'chips',
        chips: a.spanOptions.map((span) => ({
          id: String(span),
          label: `${span}°`,
          command: {
            ref: this.ref(),
            action: `control:${oscillationControlId(a.axis, 'span')}`,
            operand: { kind: 'text', value: String(span) },
          },
        })),
        selectedBind: `${bind}.span`,
      }
      children.push({
        kind: 'column',
        space: 'xs',
        showIf: `${bind}.sweeping`,
        children: [
          ...(a.spanOptions.length > 0
            ? [{ kind: 'controls' as const, bind: `controls.${key}.spans`, size: 'm' as const }]
            : []),
          stepRow('from', LEVEL_OSCILLATION_FROM_LABEL, 'from', 'fromMinus', 'fromPlus'),
          stepRow('to', LEVEL_OSCILLATION_TO_LABEL, 'to', 'toMinus', 'toPlus'),
        ],
      })
    }
    if (limitsKnown) {
      children.push({
        kind: 'column',
        space: 'xs',
        showIf: `${bind}.fixed`,
        children: [
          stepRow('angle', LEVEL_OSCILLATION_ANGLE_LABEL, 'angle', 'angleMinus', 'anglePlus'),
        ],
      })
    }
    return { kind: 'column', space: 'xs', children }
  }

  /** The extras of a level, in the spec's order; M takes at most {@link M_EXTRAS_MAX}, S none. */
  extras(level: WidgetSizeClass): readonly WidgetNode[] {
    if (level === 's' || level === 'row' || this.input.canActuate === false) return []
    const out: WidgetNode[] = []
    for (const extra of this.spec.extras) {
      if (extra === 'rows') {
        for (const row of this.input.detail.rows) {
          for (const control of row.controls) {
            const node = this.rowControl(control, level)
            if (node !== null) out.push(node)
          }
        }
        continue
      }
      if (extra === 'oscillation') {
        const node = this.oscillation(level)
        if (node !== null) out.push(node)
        continue
      }
      const secondary = this.tile.secondary.find((s) => s.type === extra)
      if (secondary === undefined) continue
      const node = this.secondary(secondary, level)
      if (node !== null) out.push(node)
    }
    if (this.tile.remote === true && level === 'l') out.push(this.openButton('remote'))
    return level === 'm' ? out.slice(0, M_EXTRAS_MAX) : out
  }
}

interface MediaButtons {
  readonly previous: readonly WidgetNode[]
  readonly next: readonly WidgetNode[]
  readonly mute: readonly WidgetNode[]
}
const NO_MEDIA_BUTTONS: MediaButtons = { previous: [], next: [], mute: [] }

interface SliderSpec {
  readonly action: string
  readonly min: number
  readonly max: number
  readonly step: number
  readonly unit: string
  readonly buttonStep?: number
}

const COVER_ACTIONS: readonly string[] = ['cover.open', 'cover.stop', 'cover.close']

const valueNode = (key: string, size: 's' | 'm' = 'm'): Extract<WidgetNode, { kind: 'value' }> => ({
  kind: 'value',
  bind: key,
  size,
  weight: 'semibold',
})

/** The headline: the value (a reading of the device) or its state words, never dropped. */
function headlineNodes(spec: LevelSpec, size: 'm' | 'xl'): readonly WidgetNode[] {
  if (spec.headline === 'value') {
    return [
      text('tile.value', { size, weight: 'semibold', lines: 1, shrink: true, ...keep }),
      text('tile.stateText', { size: 's', ink: 'muted', lines: 1, shrink: true, ...keep }),
    ]
  }
  return [text('tile.stateText', { size, weight: 'semibold', lines: 1, shrink: true, ...keep })]
}

const nameNode = (extra: Partial<Extract<WidgetNode, { kind: 'text' }>> = {}): WidgetNode =>
  text('design.name', { size: 's', weight: 'medium', lines: 1, shrink: true, ...extra })

const iconNode = (
  size: 'm' | 'l',
  extra: Partial<Extract<WidgetNode, { kind: 'icon' }>> = {},
): WidgetNode => ({
  kind: 'icon',
  bind: 'tile.icon',
  size,
  ink: 'tone',
  ...keep,
  ...extra,
})

function withPriority(node: WidgetNode, priority: number): WidgetNode {
  return { ...node, priority }
}

/** A reading's row: its label beside its value. */
function readingRow(reading: Reading): WidgetNode {
  return {
    kind: 'row',
    space: 's',
    align: 'center',
    children: [
      literal(reading.label, { size: 's', ink: 'muted', lines: 1, ...keep }),
      { kind: 'spacer', ...keep },
      { ...valueNode(reading.id, 's'), ...keep },
    ],
  }
}

/** A group's node: a header over its readings, or - one reading - only its value. */
function groupNode(group: GroupOut): WidgetNode {
  const [only] = group.readings
  if (group.readings.length === 1 && only !== undefined) {
    return valueNode(only.id, 's')
  }
  return {
    kind: 'column',
    space: 'xs',
    children: [
      literal(group.header, { size: 's', weight: 'semibold', ink: 'muted', lines: 1, ...keep }),
      ...group.readings.map((reading, i) => withPriority(readingRow(reading), i + 1)),
    ],
  }
}

function sourcesOf(groups: readonly GroupOut[]): readonly WidgetSource[] {
  return groups.flatMap((group) => group.readings.map((reading) => reading.source))
}

/** The sources a tree binds: a bind that names a declared source key keeps that source. */
function boundKeys(node: WidgetNode, into: Set<string>): void {
  if ('bind' in node && typeof node.bind === 'string') into.add(node.bind.split('.')[0] ?? '')
  if (node.kind === 'list') into.add(node.of.split('.')[0] ?? '')
  for (const child of widgetNodeChildren(node)) boundKeys(child, into)
}

function countNodes(node: WidgetNode): number {
  return 1 + widgetNodeChildren(node).reduce((n, child) => n + countNodes(child), 0)
}

/** Drops the least important droppable child of a root until the tree fits the node budget. */
export function fitToNodeBudget(root: Extract<WidgetNode, { kind: 'column' | 'row' }>): WidgetNode {
  let children = root.children
  while (countNodes({ ...root, children }) > WIDGET_MAX_NODES) {
    let worst = -1
    let worstPriority = -1
    for (const [i, child] of children.entries()) {
      if (child.priority !== undefined && child.priority >= worstPriority) {
        worst = i
        worstPriority = child.priority
      }
    }
    if (worst < 0) break
    children = children.filter((_, i) => i !== worst)
  }
  return { ...root, children }
}

function partsNode(input: DeviceDesignInput): { node: WidgetNode; source: WidgetSource } | null {
  if (input.partIds.length === 0) return null
  return {
    source: {
      key: 'parts',
      kind: 'device-tiles',
      deviceIds: [...input.partIds],
      limit: PARTS_LIMIT,
    },
    node: {
      kind: 'list',
      of: 'parts.items',
      axis: 'column',
      space: 'xs',
      limit: PARTS_LIMIT,
      item: {
        kind: 'row',
        space: 's',
        align: 'center',
        children: [
          { kind: 'icon', bind: '$.icon', size: 'm', ink: 'tone', ...keep },
          text('$.name', { size: 's', lines: 1, shrink: true }),
          { kind: 'spacer', ...keep },
          text('$.stateText', { size: 's', ink: 'muted', lines: 1, ...keep }),
        ],
      },
    },
  }
}

/**
 * The oldest renderer that draws the headline and the primary control of `nodes`. Every node kind
 * is `since 1` today ({@link WIDGET_NODE_SINCE}), so every design answers 1 until a kind ships in
 * a newer renderer; the highest `since` over the nodes is what this takes.
 */
function minRendererOf(nodes: readonly WidgetNode[]): number {
  let version = 1
  const visit = (node: WidgetNode): void => {
    version = Math.max(version, WIDGET_NODE_SINCE[node.kind])
    for (const child of widgetNodeChildren(node)) visit(child)
  }
  for (const node of nodes) visit(node)
  return Math.min(version, WIDGET_RENDERER_VERSION)
}

/** Turns a device's hero detail into its design at every level. */
export function projectDeviceDesign(input: DeviceDesignInput): DeviceDesignResult {
  const b = new Builder(input)
  const { spec, tile } = b
  const groupsFull = b.groups(undefined)
  const groupsDeduped = b.groups(spec.headlineReading)
  const primary = b.primary()
  const sources: Record<string, WidgetSource> = {
    tile: { key: 'tile', kind: 'device-tiles', deviceIds: [input.deviceId], limit: 1 },
  }
  const add = (list: readonly WidgetSource[]): void => {
    for (const source of list) sources[source.key] = source
  }

  const levelReading = b.levelReading()
  const media = b.mediaButtons()
  // S: the icon, the headline, the level beside it, the primary control, the stepper. A media player
  // adds previous / next around its primary and the mute under its volume.
  const smallRanks = b.ranks('s')
  const stepperSmall = b.stepper('s', smallRanks.stepper)
  const small = fitToNodeBudget({
    kind: 'column',
    pad: 's',
    space: 'xs',
    children: [
      {
        kind: 'row',
        align: 'center',
        space: 's',
        children: [
          iconNode('l'),
          { kind: 'spacer', ...keep },
          ...media.previous.map((n) => ({ ...n, ...smallRanks.skip })),
          ...primary.map((n) => ({ ...n, ...smallRanks.primary })),
          ...media.next.map((n) => ({ ...n, ...smallRanks.skip })),
        ],
        ...keep,
      },
      ...headlineNodes(spec, 'm').map((n) => ({ ...n })),
      ...(levelReading !== null ? [{ ...levelReading, ...smallRanks.reading }] : []),
      ...(stepperSmall !== null ? [stepperSmall] : []),
      ...media.mute.map((n) => ({ ...n, ...smallRanks.mute })),
      nameNode(),
    ],
  })

  // M: S plus up to two extras and up to six groups.
  const mediumExtras = b.extras('m')
  const mediumGroup = groupsDeduped.slice(0, M_GROUPS_MAX)
  const medium = fitToNodeBudget({
    kind: 'column',
    pad: 'm',
    space: 's',
    children: [
      {
        kind: 'row',
        align: 'center',
        space: 's',
        children: [
          iconNode('l'),
          {
            kind: 'column',
            grow: true,
            children: [nameNode(), ...headlineNodes(spec, 'm')],
            ...keep,
          },
          ...primary.map((n) => ({ ...n, ...keep })),
        ],
        ...keep,
      },
      ...mediumExtras.map((n, i) => withPriority(n, i + 1)),
      ...mediumGroup.map((g, i) => withPriority(groupNode(g), mediumExtras.length + i + 1)),
    ],
  })
  add(sourcesOf(mediumGroup))

  // L: everything, in the spec's order.
  const largeExtras = b.extras('l')
  const parts = spec.parts === true ? partsNode(input) : null
  const droppable: WidgetNode[] = [
    ...largeExtras,
    ...groupsFull.map((g) => groupNode(g)),
    ...(parts !== null ? [parts.node] : []),
  ]
  const large = fitToNodeBudget({
    kind: 'column',
    pad: 'm',
    space: 's',
    children: [
      {
        kind: 'row',
        align: 'center',
        space: 's',
        children: [
          iconNode('l'),
          {
            kind: 'column',
            grow: true,
            children: [nameNode(), ...headlineNodes(spec, 'xl')],
            ...keep,
          },
        ],
        ...keep,
      },
      ...(primary.length > 0
        ? [
            {
              kind: 'row' as const,
              space: 's' as const,
              children: primary.map((n) => ({ ...n, ...keep })),
              ...keep,
            },
          ]
        : []),
      ...droppable.map((n, i) => withPriority(n, i + 1)),
    ],
  })
  add(sourcesOf(groupsFull))
  if (parts !== null) add([parts.source])

  // Row: two levels, semantic slots; the value is never dropped, the strip is prioritised segments.
  const segments = groupsDeduped.flatMap((g) => g.readings).slice(0, ROW_SEGMENTS_MAX)
  const rowRanks = b.ranks('row')
  const inRow = (list: readonly WidgetNode[], rank: Rank): readonly WidgetNode[] =>
    list.map((n) => ({ ...n, slot: 'action' as const, ...rank }))
  const stepperRow = b.stepper('row', rowRanks.stepper)
  const row: WidgetNode = {
    kind: 'row',
    align: 'center',
    space: 's',
    pad: 's',
    children: [
      iconNode('m', { slot: 'icon' }),
      {
        kind: 'column',
        grow: true,
        children: [
          nameNode({ slot: 'name' }),
          {
            kind: 'row',
            space: 'xs',
            slot: 'state',
            ...keep,
            children: [
              text('tile.stateText', { size: 's', ink: 'muted', lines: 1, ...keep }),
              ...(levelReading !== null ? [{ ...levelReading, ...rowRanks.reading }] : []),
              ...segments.map((s, i) =>
                withPriority(
                  { ...valueNode(s.id, 's'), ink: 'muted' },
                  i + (levelReading !== null ? 2 : 1),
                ),
              ),
            ],
          },
        ],
        ...keep,
      },
      ...(spec.headline === 'value'
        ? [
            text('tile.value', {
              size: 'm',
              weight: 'semibold',
              lines: 1,
              slot: 'value' as const,
              ...keep,
            }),
          ]
        : []),
      ...inRow(media.previous, rowRanks.skip),
      ...inRow(primary, rowRanks.primary),
      ...inRow(media.next, rowRanks.skip),
      ...(stepperRow !== null ? [stepperRow] : []),
      ...inRow(media.mute, rowRanks.mute),
    ],
  }
  add(segments.map((s) => s.source))

  const sizes: Partial<Record<WidgetSizeClass, WidgetNode>> = { s: small, m: medium, l: large, row }
  const used = new Set<string>()
  for (const tree of Object.values(sizes)) boundKeys(tree, used)
  const kept = Object.values(sources).filter((s) => used.has(s.key))

  const mustDraw = [...headlineNodes(spec, 'm'), ...primary]
  return {
    design: {
      version: 2,
      id: `device-${input.deviceId}`,
      name: tile.name.length > 0 ? tile.name.slice(0, 80) : `Device ${input.deviceId}`,
      place: 'home',
      families: ['s', 'm', 'l', 'row'],
      sources: kept,
      style: { category: tile.kind },
      sizes,
      tap: 'open-device',
      minRenderer: minRendererOf(mustDraw),
    },
    commands: b.commands,
    controls: b.controls,
    look: DEVICE_DESIGN_LOOK,
  }
}
