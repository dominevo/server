/**
 * A fan's oscillation, projected from the hero model for the two surfaces that read it
 * (planning#1407): the detail's per-axis controls (state now, with the commands to run them) and
 * the tile's state mirror (flags and words a state-free design binds to). Pure: it selects and
 * words what the model already computed; it does the arithmetic of no angle.
 */
import type { Phrase } from '../../i18n/phrase.js'
import type { Draft } from '../hero/hero-draft.js'
import type { HeroAngleStep, HeroModel, HeroOscillationAxis } from '../hero/hero-model.js'
import type { DetailOscillationAxis } from './detail-schema.js'
import type { TileOscillation, TileOscillationAxis, TileText } from './tile-schema.js'
import { oscillationControlId } from './tile-sources.js'
import type { WidgetCommand, WidgetControl, WidgetControlButton } from './widget-control.js'

type Axis = Draft<HeroOscillationAxis>
type Resolve = (p: Phrase) => TileText

/** The control id of the single-flag oscillation toggle of a fan with no axes. */
export const OSCILLATION_SINGLE_ID = 'fan.oscillating'

/** `+45°`, `-45°`, `0°`: an angle as a stepper shows it. */
export function angleText(angle: number): string {
  return `${angle > 0 ? '+' : ''}${angle}°`
}

export function oscillationAxesOf(model: Draft<HeroModel>): readonly Axis[] {
  return model.gated.includes('fan') ? [] : (model.oscillation ?? [])
}

function singleFlag(model: Draft<HeroModel>): boolean | null | undefined {
  if (model.gated.includes('fan') || model.gated.includes(OSCILLATION_SINGLE_ID)) return undefined
  for (const row of model.rows) {
    if (model.gated.includes(row.id)) continue
    for (const c of row.controls) {
      if (c.kind === 'toggle' && c.id === OSCILLATION_SINGLE_ID) return c.on
    }
  }
  return undefined
}

function stepWords(step: HeroAngleStep | null): string | null {
  return step === null ? null : angleText(step.value)
}

function axisMirror(axis: Axis): TileOscillationAxis {
  const chosen = axis.spans.find((s) => s.selected)
  return {
    on: axis.oscillating,
    sweeping: axis.from !== null,
    fixed: axis.fixed !== null,
    span: chosen === undefined ? null : String(chosen.span),
    from: stepWords(axis.from),
    to: stepWords(axis.to),
    angle: stepWords(axis.fixed),
    can: {
      fromMinus: axis.from?.minus != null,
      fromPlus: axis.from?.plus != null,
      toMinus: axis.to?.minus != null,
      toPlus: axis.to?.plus != null,
      angleMinus: axis.fixed?.minus != null,
      anglePlus: axis.fixed?.plus != null,
    },
  }
}

function summaryOn(axes: readonly Axis[]): boolean | null {
  const flags = axes.map((a) => a.oscillating).filter((f): f is boolean => f !== null)
  if (flags.length === 0) return null
  return flags.some((f) => f)
}

/** The tile's mirror of the oscillation; `undefined` for a device that has none. */
export function tileOscillationOf(model: Draft<HeroModel>): TileOscillation | undefined {
  const axes = oscillationAxesOf(model)
  if (axes.length > 0) {
    const horizontal = axes.find((a) => a.axis === 'horizontal')
    const vertical = axes.find((a) => a.axis === 'vertical')
    return {
      on: summaryOn(axes),
      ...(horizontal === undefined ? {} : { horizontal: axisMirror(horizontal) }),
      ...(vertical === undefined ? {} : { vertical: axisMirror(vertical) }),
    }
  }
  const flag = singleFlag(model)
  return flag === undefined ? undefined : { on: flag }
}

function stepControl(
  model: Draft<HeroModel>,
  axis: Axis,
  part: 'from' | 'to' | 'angle',
  step: HeroAngleStep | null,
): WidgetControl | null {
  if (step === null) return null
  const id = oscillationControlId(axis.axis, part)
  const button = (dir: -1 | 1, target: number | null): WidgetControlButton => ({
    id: `${id}.${dir < 0 ? 'minus' : 'plus'}`,
    icon: dir < 0 ? 'minus' : 'plus',
    ...(target === null
      ? {}
      : {
          command: {
            ref: { kind: 'device', deviceId: model.deviceId },
            action: `control:${id}`,
            operand: { kind: 'step', value: dir },
          } satisfies WidgetCommand,
        }),
  })
  return {
    kind: 'stepper',
    minus: button(-1, step.minus),
    value: angleText(step.value),
    plus: button(1, step.plus),
  }
}

function axisDetail(model: Draft<HeroModel>, axis: Axis, t: Resolve): DetailOscillationAxis {
  const label = t(axis.label)
  const id = oscillationControlId(axis.axis)
  const command = (control: string, operand: WidgetCommand['operand']): WidgetCommand => ({
    ref: { kind: 'device', deviceId: model.deviceId },
    action: `control:${control}`,
    operand,
  })
  const spanId = oscillationControlId(axis.axis, 'span')
  return {
    axis: axis.axis,
    label,
    icon: axis.icon,
    oscillating: axis.oscillating,
    sweepFrom: axis.sweepFrom,
    sweepTo: axis.sweepTo,
    angle: axis.angle,
    min: axis.min,
    max: axis.max,
    step: axis.step,
    minSpan: axis.minSpan,
    spanOptions: [...axis.spanOptions],
    toggle:
      axis.oscillating === null
        ? null
        : {
            kind: 'buttons',
            buttons: [
              {
                id,
                icon: axis.icon,
                label: label.text,
                command: command(id, { kind: 'text', value: 'toggle' }),
                selected: axis.oscillating,
              },
            ],
          },
    spans:
      axis.spans.length === 0
        ? null
        : {
            kind: 'chips',
            chips: axis.spans.map((s) => ({
              id: String(s.span),
              label: `${s.span}°`,
              command: command(spanId, { kind: 'text', value: String(s.span) }),
            })),
            ...(axis.spans.some((s) => s.selected)
              ? { selected: String(axis.spans.find((s) => s.selected)?.span) }
              : {}),
          },
    from: stepControl(model, axis, 'from', axis.from),
    to: stepControl(model, axis, 'to', axis.to),
    fixed: stepControl(model, axis, 'angle', axis.fixed),
  }
}

/** The detail's oscillation axes; `undefined` for a device with none (or a caller who may not act). */
export function detailOscillationOf(
  model: Draft<HeroModel>,
  t: Resolve,
): readonly DetailOscillationAxis[] | undefined {
  const axes = oscillationAxesOf(model)
  return axes.length === 0 ? undefined : axes.map((a) => axisDetail(model, a, t))
}
