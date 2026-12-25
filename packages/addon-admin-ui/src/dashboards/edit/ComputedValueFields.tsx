/** The settings of a computed value, with what it gives now above them. */
import {
  CAP_RUNTIME_FIELD_UNITS,
  COMPUTED_VALUE_BOUNDS,
  type ComputedOp,
  type DeviceRule,
  readComputedValue,
  readDeviceRule,
  unitDimension,
  unitsForDimension,
} from '@dominevo/types'
import { Button, DeviceValuePicker, ErrorBox, FormField, Input, Select } from '@dominevo/ui-library'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MayBeOld } from '../widgets/AutoState'
import { ValueLine, ValueNumber } from '../widgets/ComputedValueWidget'
import { ruleName } from '../widgets/rule-texts'
import { madeOfText, noValueText, type ValueAnswer } from '../widgets/value-texts'
import type { AutoFieldsProps } from './AutoListFields'
import { type Config, draftRuleOf, ruleProblemKey } from './auto-draft'
import { FormulaField } from './FormulaField'
import { PreviewBox } from './PreviewBox'
import { RuleFields } from './RuleFields'
import { ThresholdFields } from './ThresholdFields'
import { type AutoPreview, useAutoPreview } from './use-auto-preview'
import {
  opOf,
  liveReadings,
  readingsOf,
  removedReadings,
  storedValueOf,
  thresholdsOf,
  VALUE_OPS,
  withOp,
  withoutRemoved,
  withReadings,
} from './value-draft'

/** The devices that measure something. */
const MEASURES = {
  caps: [...new Set([...Object.keys(CAP_RUNTIME_FIELD_UNITS), 'numeric-sensor', 'battery'])],
}
const DECIMALS = Array.from({ length: COMPUTED_VALUE_BOUNDS.decimals + 1 }, (_, i) => String(i))
const AUTO = 'auto'

const isValue = (answer: AutoPreview['answer']): answer is ValueAnswer => answer?.kind === 'value'

/** The unit is not known when nothing answered; a number without a unit is known to have none. */
const isMeasured = ({ value, unit }: ValueAnswer): boolean => value !== null || unit !== ''

interface ValuePreviewProps {
  readonly op: ComputedOp
  readonly preview: AutoPreview
  /** A device it is made of was removed. */
  readonly removed: boolean
}

function ValuePreview({ op, preview, removed }: ValuePreviewProps): ReactNode {
  const { t } = useTranslation()
  const { answer, auto, read } = preview
  const value = isValue(answer) ? answer : null
  return (
    <PreviewBox
      read={read}
      heading={value && t('dashboards.auto.edit.preview')}
      onRetry={auto.reload}
    >
      {value && value.value === null && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-foreground">{noValueText(value, t, removed)}</p>
          {auto.stale && <MayBeOld />}
        </div>
      )}
      {value && value.value !== null && (
        <div className="flex flex-col gap-1.5">
          <ValueNumber op={op} answer={value} size="preview" />
          <ValueLine op={op} answer={value} stale={auto.stale} removed={removed} />
        </div>
      )}
    </PreviewBox>
  )
}

/** What is still to be chosen, or put right. */
function unfinishedKey(op: ComputedOp, config: Config, rule: DeviceRule | null): string {
  const starts = thresholdsOf(config).map(({ from }) => from)
  if (new Set(starts).size < starts.length) return 'dashboards.value.edit.sameThreshold'
  if (op === 'count') return rule === null ? 'dashboards.auto.notUnderstood' : ruleProblemKey(rule)
  const { length } = readingsOf(config)
  if (length === 0) return 'dashboards.value.edit.noReading'
  if (op === 'difference' && length !== 2) return 'dashboards.value.edit.twoReadings'
  return op === 'formula' ? 'dashboards.value.edit.formulaProblem' : 'dashboards.auto.notUnderstood'
}

interface PartProps {
  readonly op: ComputedOp
  readonly config: Config
  readonly onChange: (config: Config) => void
}

/** What it is worked out from: only administrators choose it. */
function SourceFields({ op, config, onChange }: PartProps): ReactNode {
  const { t } = useTranslation()
  const rule = draftRuleOf(config['rule'])
  const removed = removedReadings(config)
  const labels = {
    op: t('dashboards.value.edit.op'),
    readings: t('dashboards.value.edit.readings'),
  }
  return (
    <>
      <FormField label={labels.op}>
        <Select
          aria-label={labels.op}
          value={op}
          onChange={(event) => {
            const next = VALUE_OPS.find((id) => id === event.target.value)
            if (next !== undefined) onChange(withOp(config, next))
          }}
          options={VALUE_OPS.map((id) => ({ value: id, label: t(`dashboards.value.op.${id}`) }))}
        />
      </FormField>
      {op === 'count' ? (
        rule && <RuleFields rule={rule} onChange={(next) => onChange({ ...config, rule: next })} />
      ) : (
        <FormField
          label={labels.readings}
          {...(op === 'difference' && { description: t('dashboards.value.edit.firstLess') })}
        >
          <DeviceValuePicker
            multiple
            requires={MEASURES}
            value={liveReadings(config)}
            onChange={(picked) => onChange(withReadings(config, picked))}
            maxItems={(op === 'difference' ? 2 : COMPUTED_VALUE_BOUNDS.inputs) - removed}
          />
        </FormField>
      )}
      {op !== 'count' && removed > 0 && (
        <ErrorBox
          variant="warning"
          message={t('dashboards.value.edit.removed', { count: removed })}
          action={
            <Button size="sm" variant="secondary" onClick={() => onChange(withoutRemoved(config))}>
              {t('dashboards.value.edit.goOnWithout', { count: removed })}
            </Button>
          }
        />
      )}
      {op === 'formula' && (
        <FormulaField
          inputs={readingsOf(config)}
          requires={MEASURES}
          value={typeof config['expr'] === 'string' ? config['expr'] : ''}
          onChange={(expr) => onChange({ ...config, expr })}
        />
      )}
    </>
  )
}

/** One setting that is the hub's own choice unless the person takes another. */
interface ChoiceProps {
  readonly name: 'unit' | 'decimals'
  readonly choices: readonly string[]
  readonly value: string | undefined
  readonly onChange: (value: string | undefined) => void
}

function Choice({ name, choices, value, onChange }: ChoiceProps): ReactNode {
  const { t } = useTranslation()
  const label = t(`dashboards.value.edit.${name}`)
  return (
    <FormField label={label}>
      <Select
        aria-label={label}
        value={value ?? AUTO}
        onChange={({ target }) => onChange(target.value === AUTO ? undefined : target.value)}
        options={[
          { value: AUTO, label: t('dashboards.value.edit.automatic') },
          ...choices.map((id) => ({ value: id, label: id })),
        ]}
      />
    </FormField>
  )
}

/** How the number is written: a unit its readings convert to, and how many decimals. */
function NumberFields({
  op,
  answer,
  ...props
}: PartProps & { answer: ValueAnswer | null }): ReactNode {
  const { config, onChange } = props
  const set = (key: string, value: unknown): void => {
    const { [key]: _old, ...others } = config
    onChange(value === undefined ? others : { ...others, [key]: value })
  }
  const dimension = answer === null ? undefined : unitDimension(answer.baseUnit)
  const units = dimension === undefined ? [] : unitsForDimension(dimension)
  const { unit, decimals } = config
  const { t } = useTranslation()
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {op === 'formula' && (
        <FormField label={t('dashboards.value.edit.formulaUnit')}>
          <Input
            aria-label={t('dashboards.value.edit.formulaUnit')}
            value={typeof unit === 'string' ? unit : ''}
            maxLength={COMPUTED_VALUE_BOUNDS.unitLength}
            onChange={({ target }) => set('unit', target.value === '' ? undefined : target.value)}
          />
        </FormField>
      )}
      {op !== 'formula' && units.length > 1 && (
        <Choice
          name="unit"
          choices={units}
          value={typeof unit === 'string' ? unit : undefined}
          onChange={(next) => set('unit', next)}
        />
      )}
      <Choice
        name="decimals"
        choices={DECIMALS}
        value={typeof decimals === 'number' ? String(decimals) : undefined}
        onChange={(next) => set('decimals', next === undefined ? undefined : Number(next))}
      />
    </div>
  )
}

function MadeOf({ op, config }: Omit<PartProps, 'onChange'>): ReactNode {
  const { t, i18n } = useTranslation()
  const rule = op === 'count' ? readDeviceRule(config['rule']) : null
  return (
    <p className="text-sm text-foreground">
      {op !== 'count'
        ? madeOfText(op, readingsOf(config).length, t)
        : rule?.ok && ruleName(rule.rule, { t, language: i18n.language })}
      <span className="block pt-0.5 text-xs text-foreground-muted">
        {t('dashboards.value.edit.adminOnly')}
      </span>
    </p>
  )
}

export function ComputedValueFields(props: AutoFieldsProps): ReactNode {
  const { callerId, widget, config, isAdmin, onChange, onAnswer } = props
  const { t } = useTranslation()
  const asked = useMemo(() => storedValueOf(config), [config])
  const preview = useAutoPreview(callerId, widget, asked)
  const { answer } = preview
  useEffect(() => onAnswer(answer), [answer, onAnswer])
  // The fields keep the unit they were in while the next answer is on its way.
  const [last, setLast] = useState<ValueAnswer | null>(null)
  if (isValue(answer) && answer !== last) setLast(answer)
  const op = opOf(config)
  if (op === undefined) {
    return <ErrorBox variant="warning" message={t('dashboards.auto.notUnderstood')} />
  }
  const part = { op, config, onChange }
  const units =
    op === 'count' || op === 'formula'
      ? { base: '', shown: op === 'formula' ? String(config['unit'] ?? '') : '' }
      : last !== null && isMeasured(last)
        ? { base: last.baseUnit, shown: last.unit }
        : null
  return (
    <>
      {readComputedValue(asked).ok ? (
        <ValuePreview
          op={op}
          preview={preview}
          removed={op !== 'count' && removedReadings(config) > 0}
        />
      ) : (
        <ErrorBox
          variant="warning"
          message={t(unfinishedKey(op, config, draftRuleOf(config['rule'])))}
        />
      )}
      {isAdmin ? <SourceFields {...part} /> : <MadeOf op={op} config={config} />}
      {op !== 'count' && <NumberFields {...part} answer={last} />}
      <ThresholdFields
        op={op}
        value={thresholdsOf(config)}
        units={units}
        now={last?.value ?? null}
        onChange={(thresholds) => onChange({ ...config, thresholds: [...thresholds] })}
      />
    </>
  )
}
