import type { ReactElement } from 'react'
import { useUiText } from '../../../../contexts/ui-text'
import { AngleRangeArc } from '../../../angle-range-arc'
import { CardButton } from '../../parts/CardButton'
import { useCardGating } from '../../shell/gating'
import { type FanAxisModel, type FanAxisName, type FanAxisPatch, signedDegrees } from './model'

export interface AxisControlsProps {
  readonly name: FanAxisName
  readonly axis: FanAxisModel
  /** The fan is off: every control of the axis is drawn and takes no press. */
  readonly disabled: boolean
  readonly onAxis: (axis: FanAxisName, patch: FanAxisPatch) => void
}

/** A stepper button is narrower than a card button so two axes sit side by side on the large card. */
const STEP_BUTTON = 'min-w-9 px-1.5'

interface AngleStepperProps {
  readonly name: FanAxisName
  readonly field: 'from' | 'to' | 'angle'
  readonly label: string
  readonly step: NonNullable<FanAxisModel['from']>
  readonly disabled: boolean
  readonly onAxis: AxisControlsProps['onAxis']
}

/** A label, the angle now and a minus / plus pair; a target the hub did not offer is a disabled button. */
function AngleStepper({
  name,
  field,
  label,
  step,
  disabled,
  onAxis,
}: AngleStepperProps): ReactElement {
  const t = useUiText()
  const patch = (target: number | null): FanAxisPatch | null => {
    if (target === null) return null
    if (field === 'from') return { sweepFrom: target }
    if (field === 'to') return { sweepTo: target }
    return { angle: target }
  }
  const press = (target: number | null) => () => {
    const next = patch(target)
    if (next !== null) onAxis(name, next)
  }
  return (
    <span
      className="inline-flex items-center gap-1 text-xs"
      data-testid={`dc-fan-axis-${name}-${field}`}
    >
      <span className="text-foreground-muted">{label}</span>
      <CardButton
        glyph="minus"
        className={STEP_BUTTON}
        aria-label={t('uiLibrary.deviceCard.fan.less', '{{name}}: decrease', {
          name: label,
        })}
        disabled={disabled || step.minus === null}
        data-testid={`dc-fan-axis-${name}-${field}-minus`}
        onClick={press(step.minus)}
      />
      <b className="min-w-10 text-center tabular-nums">{signedDegrees(step.value)}</b>
      <CardButton
        glyph="plus"
        className={STEP_BUTTON}
        aria-label={t('uiLibrary.deviceCard.fan.more', '{{name}}: increase', {
          name: label,
        })}
        disabled={disabled || step.plus === null}
        data-testid={`dc-fan-axis-${name}-${field}-plus`}
        onClick={press(step.plus)}
      />
    </span>
  )
}

/**
 * One oscillation axis: its switch, the span chips, From and To (or the fixed
 * angle) and the arc. Every number it sends comes from the hub's model
 * unchanged. An axis whose limits the device does not report has the switch
 * alone; a reading the device did not report shows "—" and is not drawn as 0.
 */
export function AxisControls({ name, axis, disabled, onAxis }: AxisControlsProps): ReactElement {
  const t = useUiText()
  const gating = useCardGating()
  const inert = disabled || gating.blocked
  const horizontal = name === 'horizontal'
  const title = horizontal
    ? t('uiLibrary.deviceCard.fan.horizontal', 'Horizontal')
    : t('uiLibrary.deviceCard.fan.vertical', 'Vertical')
  const oscillate = horizontal
    ? t('uiLibrary.deviceCard.fan.oscillateHorizontal', 'Oscillate horizontally')
    : t('uiLibrary.deviceCard.fan.oscillateVertical', 'Oscillate vertically')
  const { min, max, step, sweepFrom, sweepTo } = axis
  const arcShown =
    axis.from !== null &&
    axis.to !== null &&
    min !== null &&
    max !== null &&
    step !== null &&
    sweepFrom !== null &&
    sweepTo !== null
  return (
    <div
      className="flex min-w-0 max-w-full flex-col items-center gap-2 text-sm text-foreground"
      data-testid={`dc-fan-axis-${name}-controls`}
    >
      {axis.oscillating === null ? null : (
        <CardButton
          glyph={horizontal ? 'swingHorizontal' : 'swing'}
          tone={axis.oscillating ? 'on' : 'default'}
          aria-pressed={axis.oscillating}
          disabled={disabled}
          data-testid={`dc-fan-axis-${name}-osc`}
          onClick={() => onAxis(name, { oscillating: !axis.oscillating })}
        >
          {oscillate}
        </CardButton>
      )}
      {axis.spans.length === 0 ? null : (
        <div
          role="group"
          aria-label={t('uiLibrary.deviceCard.fan.spans', 'Sweep')}
          className="flex flex-wrap items-center justify-center gap-1"
          data-testid={`dc-fan-axis-${name}-spans`}
        >
          {axis.spans.map((s) => (
            <CardButton
              key={s.span}
              tone={s.selected ? 'on' : 'default'}
              aria-pressed={s.selected}
              disabled={disabled}
              data-testid={`dc-fan-axis-${name}-span-${String(s.span)}`}
              onClick={() => onAxis(name, { sweepFrom: s.sweepFrom, sweepTo: s.sweepTo })}
            >
              {`${String(s.span)}°`}
            </CardButton>
          ))}
        </div>
      )}
      {axis.from === null || axis.to === null ? null : (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <AngleStepper
            name={name}
            field="from"
            label={t('uiLibrary.angleArc.from', 'From')}
            step={axis.from}
            disabled={disabled}
            onAxis={onAxis}
          />
          <AngleStepper
            name={name}
            field="to"
            label={t('uiLibrary.angleArc.to', 'To')}
            step={axis.to}
            disabled={disabled}
            onAxis={onAxis}
          />
        </div>
      )}
      {axis.fixed === null ? null : (
        <AngleStepper
          name={name}
          field="angle"
          label={t('uiLibrary.deviceCard.fan.fixed', 'Fixed')}
          step={axis.fixed}
          disabled={disabled}
          onAxis={onAxis}
        />
      )}
      {arcShown ? (
        <AngleRangeArc
          from={sweepFrom}
          to={sweepTo}
          min={min}
          max={max}
          step={step}
          minSpan={axis.minSpan}
          orientation={name}
          disabled={inert}
          ariaLabel={`${title}: ${oscillate}`}
          testId={`dc-fan-axis-${name}-arc`}
          onCommit={(r) => onAxis(name, { sweepFrom: r.from, sweepTo: r.to })}
        />
      ) : null}
    </div>
  )
}
