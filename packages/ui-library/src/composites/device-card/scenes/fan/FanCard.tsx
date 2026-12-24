import type { ReactElement } from 'react'
import { useUiText } from '../../../../contexts/ui-text'
import { cn } from '../../../../lib/cn'
import { AmbientFx } from '../../illustrations/AmbientFx'
import { type FanAxisDrawing, FanIllustration } from '../../illustrations/FanIllustration'
import { MenuButton } from '../../parts/MenuButton'
import { PopoverButton } from '../../parts/PopoverButton'
import { useTimerSince } from '../../parts/SwitchTimer'
import {
  type BottomRow,
  rowButtons,
  rowControls,
  rowSelector,
  rowStats,
  rowTimer,
  rowTrend,
} from '../../shell/bottom-rows'
import { columnButton, columnSlider } from '../../shell/column-items'
import { DeviceCard } from '../../shell/DeviceCard'
import type { CardOrientation } from '../../shell/model'
import { SCENE_DRAWING_CLASS } from '../../shell/scene-layout'
import { unknownPowerItems, unknownStateLabel } from '../../shell/unknown-state'
import { AxisControls } from './AxisControls'
import {
  type FanAxisModel,
  type FanAxisName,
  type FanCardActions,
  type FanCardModel,
  type FanReading,
  signedDegrees,
} from './model'

/** The most readings one readout row holds: three keeps a long label such as "Temperatura" whole on a phone. */
const READOUT_PER_ROW = 3 as const

/** The device's own readings as secondary rows under the fan's controls: read-only, never a control. */
function readoutRows(
  readings: readonly FanReading[],
  open: FanReadingOpen | undefined,
): readonly BottomRow[] {
  const rows: BottomRow[] = []
  for (let from = 0; from < readings.length; from += READOUT_PER_ROW) {
    rows.push(
      rowStats(`readings-${String(from)}`, {
        columns: READOUT_PER_ROW,
        testId: 'dc-fan-readings',
        cellTestId: 'dc-fan-reading',
        stats: readings.slice(from, from + READOUT_PER_ROW).map((r) => ({
          id: r.id,
          name: r.name,
          value: r.value,
          ...(r.visual === undefined ? {} : { visual: r.visual }),
          ...(open === undefined
            ? {}
            : {
                onSelect: open.onSelect,
                selected: r.id === open.selectedId,
                dimmed: open.selectedId !== null && r.id !== open.selectedId,
              }),
        })),
      }),
    )
  }
  if (open?.detail !== undefined && open.detail !== null) {
    rows.push(rowTrend('readings-detail', { trend: open.detail }))
  }
  return rows
}

/** Which reading is open: a tap on a readout cell opens its chart under the readout rows. */
export interface FanReadingOpen {
  readonly selectedId: string | null
  readonly onSelect: (id: string) => void
  /** The open reading's chart; `null` = none open. */
  readonly detail: ReactElement | null
}

export interface FanCardProps {
  readonly model: FanCardModel
  readonly actions: FanCardActions
  readonly orientation?: CardOrientation
  readonly showName?: boolean
  /** Makes the readout cells buttons that open that reading's chart (absent = read-only). */
  readonly readingOpen?: FanReadingOpen
}

/** The compact card's axis: one button says the sweep (or the held angle); its popover holds the controls. */
function AxisButton({
  name,
  axis,
  disabled,
  onAxis,
}: {
  readonly name: FanAxisName
  readonly axis: FanAxisModel
  readonly disabled: boolean
  readonly onAxis: FanCardActions['onAxis']
}): ReactElement {
  const t = useUiText()
  const title =
    name === 'horizontal'
      ? t('uiLibrary.deviceCard.fan.horizontal', 'Horizontal')
      : t('uiLibrary.deviceCard.fan.vertical', 'Vertical')
  return (
    <PopoverButton
      glyph={name === 'horizontal' ? 'swingHorizontal' : 'swing'}
      tone={axis.oscillating === true ? 'on' : 'default'}
      ariaLabel={title}
      disabled={disabled}
      testId={`dc-fan-axis-${name}`}
      label={
        <>
          {title}{' '}
          <small className="text-foreground-muted tabular-nums">{axisSummary(t, axis)}</small>
        </>
      }
    >
      <AxisControls name={name} axis={axis} disabled={disabled} onAxis={onAxis} />
    </PopoverButton>
  )
}

/** "90°" while it sweeps, "fixed +15°" while it holds, "—" when the device does not say which. */
function axisSummary(t: ReturnType<typeof useUiText>, axis: FanAxisModel): string {
  if (axis.oscillating === true && axis.sweepFrom !== null && axis.sweepTo !== null)
    return `${String(axis.sweepTo - axis.sweepFrom)}°`
  if (axis.oscillating === false && axis.angle !== null)
    return t('uiLibrary.deviceCard.fan.fixedAt', 'fixed {{angle}}', {
      angle: signedDegrees(axis.angle),
    })
  return '—'
}

function oscillationWord(t: ReturnType<typeof useUiText>, model: FanCardModel): string | null {
  const axes = model.axes
  if (axes !== null) {
    const h = axes.horizontal?.oscillating === true
    const v = axes.vertical?.oscillating === true
    if (h && v) return t('uiLibrary.deviceCard.fan.oscillates3d', 'oscillates 3D')
    if (h || v) return t('uiLibrary.deviceCard.fan.oscillates', 'oscillates')
    return t('uiLibrary.deviceCard.fan.still', 'fixed')
  }
  return null
}

/**
 * The fan: on / off, its speed beside it, the presets, the blade direction,
 * and the oscillation — one switch, or its axes: inline controls on the large card, one popover per axis on the compact one — then the switch's timed run.
 */
export function FanCard({
  model,
  actions,
  orientation = 'vertical',
  showName = true,
  readingOpen,
}: FanCardProps): ReactElement {
  const t = useUiText()
  const on = model.on === true
  const label =
    model.on === null
      ? unknownStateLabel(t)
      : on
        ? t('uiLibrary.deviceCard.fan.on', 'On')
        : t('uiLibrary.deviceCard.fan.off', 'Off')
  const osc = oscillationWord(t, model)
  const running =
    model.speed === null ? osc : [`${model.speed}%`, osc].filter((x) => x !== null).join(' · ')
  const since = useTimerSince(model.timer, on ? running || null : model.since)
  const reverse = model.direction === 'reverse'
  const unknown = model.on === null
  const axes = model.axes
  const pending = model.pending === true
  return (
    <DeviceCard
      kind="fan"
      common={model.common}
      actions={actions}
      orientation={orientation}
      showName={showName}
      activity={on ? 'run' : 'off'}
      state={{ label, since, tone: on ? 'info' : 'muted' }}
      scene={{
        imageFx: on ? (
          <AmbientFx role="fan" activity="run" swing={false} speed={model.speed ?? 60} />
        ) : null,
        columns: {
          left:
            model.speed === null || unknown
              ? []
              : [
                  columnSlider('speed', {
                    value: model.speed,
                    min: 0,
                    max: 100,
                    step: model.speedStep,
                    ariaLabel: t('uiLibrary.deviceCard.fan.speed', 'Speed'),
                    disabled: !on || pending,
                    valueLabel: (v) => (on && !pending ? `${v}%` : null),
                    onCommit: actions.onSpeed,
                    testId: 'dc-fan-speed',
                  }),
                ],
          right: [
            ...(unknown
              ? unknownPowerItems('dc-fan', actions.onPower, t)
              : [
                  columnButton('power', {
                    glyph: 'power',
                    tone: on ? 'primary' : 'default',
                    label: on
                      ? t('uiLibrary.deviceCard.turnOff', 'Turn off')
                      : t('uiLibrary.deviceCard.turnOn', 'Turn on'),
                    testId: 'dc-fan-power',
                    onPress: () => actions.onPower(!on),
                  }),
                ]),
            ...(model.oscillating === null || axes !== null
              ? []
              : [
                  columnButton('oscillate', {
                    glyph: 'swingHorizontal',
                    tone: model.oscillating ? 'on' : 'default',
                    pressed: model.oscillating,
                    disabled: !on,
                    label: t('uiLibrary.deviceCard.fan.oscillation', 'Oscillation'),
                    testId: 'dc-fan-oscillate',
                    onPress: () => actions.onOscillating(model.oscillating !== true),
                  }),
                ]),
            ...(model.direction === null
              ? []
              : [
                  columnButton('direction', {
                    glyph: reverse ? 'directionReverse' : 'directionForward',
                    disabled: !on || pending,
                    label: pending
                      ? t('uiLibrary.deviceCard.fan.direction', 'Direction')
                      : reverse
                        ? t('uiLibrary.deviceCard.fan.winter', 'Winter')
                        : t('uiLibrary.deviceCard.fan.summer', 'Summer'),
                    testId: 'dc-fan-direction',
                    onPress: () => actions.onDirection(reverse ? 'forward' : 'reverse'),
                  }),
                ]),
          ],
        },
        image: (
          <FanIllustration
            on={on}
            speed={model.speed}
            reverse={reverse}
            sway={model.oscillating === true}
            axes={
              axes === null
                ? null
                : {
                    horizontal: drawnAxis(axes.horizontal),
                    vertical: drawnAxis(axes.vertical),
                  }
            }
            className={cn(SCENE_DRAWING_CLASS, unknown && 'opacity-45')}
          />
        ),
        bottom: [
          ...readoutRows(model.readings ?? [], readingOpen),
          ...(model.presets.length === 0
            ? []
            : [
                rowSelector('preset', {
                  control: (
                    <MenuButton
                      options={model.presets}
                      value={model.preset}
                      onChange={actions.onPreset}
                      ariaLabel={t('uiLibrary.deviceCard.fan.preset', 'Preset')}
                      disabled={!on}
                      testId="dc-fan-preset"
                      layout="stacked"
                    />
                  ),
                }),
              ]),
          ...(axes === null
            ? []
            : orientation === 'horizontal'
              ? [
                  rowControls('axes', {
                    controls: [
                      ...axisEntries(axes).map(([name, axis]) => (
                        <AxisControls
                          key={name}
                          name={name}
                          axis={axis}
                          disabled={!on}
                          onAxis={actions.onAxis}
                        />
                      )),
                    ],
                  }),
                ]
              : [
                  rowButtons('axes', {
                    buttons: axisEntries(axes).map(([name, axis]) => (
                      <AxisButton
                        key={name}
                        name={name}
                        axis={axis}
                        disabled={!on}
                        onAxis={actions.onAxis}
                      />
                    )),
                  }),
                ]),
          ...(model.timer === null ? [] : [rowTimer('timer', { timer: model.timer, actions })]),
        ],
      }}
    />
  )
}

const STILL_AXIS: FanAxisDrawing = {
  oscillating: false,
  from: 0,
  to: 0,
  fixed: 0,
}

/** The axes the fan reports, horizontal first. */
function axisEntries(
  axes: NonNullable<FanCardModel['axes']>,
): readonly (readonly [FanAxisName, FanAxisModel])[] {
  return [
    ...(axes.horizontal === null ? [] : [['horizontal', axes.horizontal] as const]),
    ...(axes.vertical === null ? [] : [['vertical', axes.vertical] as const]),
  ]
}

/** What the illustration draws: a sweep or an angle the device did not report is drawn at rest, never invented as a reading. */
function drawnAxis(axis: FanAxisModel | null): FanAxisDrawing {
  if (axis === null) return STILL_AXIS
  const sweeping = axis.oscillating === true && axis.sweepFrom !== null && axis.sweepTo !== null
  return {
    oscillating: sweeping,
    from: axis.sweepFrom ?? 0,
    to: axis.sweepTo ?? 0,
    fixed: axis.angle ?? 0,
  }
}
