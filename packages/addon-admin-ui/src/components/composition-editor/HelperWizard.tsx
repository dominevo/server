/**
 * New or edit a group helper as its template (D944). Two steps: the template,
 * then ONE page with the parameters (reducer / name) and, below them, the
 * members via the common source selector, in create and in edit alike
 * (planning#984). The type is fixed once chosen: there is no way back to the
 * type list. A camera block or an input helper has no members and shows only
 * its parameters (planning#580).
 */
import {
  ACTIVE_CRITERIA,
  CALENDAR_PERIODS,
  DERIVATIVE_UNITS,
  EXPRESSION_OUTPUTS,
  groupTemplate,
  RESET_PERIODS,
  ROLLING_SPANS,
  type RollingSpan,
  STATISTIC_STATS,
} from '@dominevo/types'
import {
  Button,
  CameraGridLayoutEditor,
  ExpressionInput,
  Input,
  Select,
  Textarea,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { SourceSelector } from '../device/customize/source-selector/SourceSelector'
import { devicePath } from '../../lib/customization-routes'
import { RefusalList } from './RefusalList'
import { HelperTemplatePicker } from './HelperTemplatePicker'
import { CropCameraFields } from './CropCameraFields'
import { TerminalCameraPicker } from './TerminalCameraPicker'
import {
  canSaveDraft,
  type DerivativeFormDraft,
  draftForPick,
  draftMembers,
  type ExpressionFormDraft,
  type HelperDraft,
  type HelperFormDraft,
  type HelperSaveIntent,
  type HelperSaveResult,
  type InputFormDraft,
  inputDraftProblems,
  type HelperTemplatePick,
  type IntegralFormDraft,
  datetimeModes,
  isCameraDraft,
  isMemberlessDraft,
  memberRequest,
  type RefusalLine,
  type StatisticFormDraft,
  type ThresholdFormDraft,
  withActive,
  withAggregate,
  withDraftMembers,
  withName,
  withTemplate,
} from './helper-form-model'

type WizardStep = 'template' | 'form'

export interface HelperWizardProps {
  readonly initial: HelperDraft | null
  readonly start: WizardStep
  readonly purpose: 'create' | 'edit'
  readonly saving: boolean
  readonly onSave: (draft: HelperDraft, intent: HelperSaveIntent) => Promise<HelperSaveResult>
  readonly onDraftChange?: (draft: HelperDraft | null) => void
  /** Create only: the picker's Advanced "Free composition" tile. */
  readonly onDevice?: () => void
  /** Create only: a preset tile of the picker. */
  readonly onPreset?: (presetId: string) => void
  /**
   * Create only: leave for the new device. A grid does not leave on save, it
   * first shows its cells editor (the engine's own `camera-grid-layout`),
   * and this runs from that step's Done button.
   */
  readonly onOpenDevice?: (deviceId: number) => void
  /**
   * The host is a full-height dialog: the member list takes the remaining
   * height and scrolls, and the action row stays at the bottom.
   */
  readonly fillHeight?: boolean
}

interface CreatedDevice {
  readonly deviceId: number
  readonly name: string
}

export function HelperWizard({
  initial,
  start,
  purpose,
  saving,
  onSave,
  onDraftChange,
  onDevice,
  onPreset,
  onOpenDevice,
  fillHeight = false,
}: HelperWizardProps): ReactNode {
  const { t } = useTranslation()
  const [step, setStep] = useState<WizardStep>(initial === null ? 'template' : start)
  const [draft, setDraft] = useState<HelperDraft | null>(initial)
  const [refusals, setRefusals] = useState<readonly RefusalLine[]>([])
  const [created, setCreated] = useState<CreatedDevice | null>(null)
  // The grid camera just made, whose cells are being laid out before leaving.
  const [layingOut, setLayingOut] = useState<number | null>(null)
  // A second click while a save runs is a no-op: the ref closes the window
  // before the state re-render disables the buttons.
  const inFlight = useRef(false)
  const [pressed, setPressed] = useState<HelperSaveIntent | null>(null)
  const busy = saving || pressed !== null

  useEffect(() => {
    onDraftChange?.(draft)
  }, [draft, onDraftChange])

  const pick = (chosen: HelperTemplatePick): void => {
    setDraft((current) => {
      if (chosen.kind === 'group' && current?.kind === 'group') {
        return withTemplate(current, chosen.templateId)
      }
      return draftForPick(chosen)
    })
    setRefusals([])
    setCreated(null)
    setStep('form')
  }

  const save = (intent: HelperSaveIntent): void => {
    if (draft === null || inFlight.current) return
    inFlight.current = true
    setPressed(intent)
    const savingDraft = draft
    void (async () => {
      let result: HelperSaveResult
      try {
        result = await onSave(savingDraft, intent)
      } finally {
        inFlight.current = false
        setPressed(null)
      }
      if (result.kind === 'refused') {
        setRefusals(result.lines)
        return
      }
      if (intent === 'open' && savingDraft.kind === 'grid' && onOpenDevice !== undefined) {
        setLayingOut(result.deviceId)
        return
      }
      if (intent === 'again') {
        setCreated({
          deviceId: result.deviceId,
          name: savingDraft.name.trim(),
        })
        setDraft(null)
        setStep('template')
        setRefusals([])
      }
    })()
  }

  const request = draft === null ? null : memberRequest(draft)
  const template = draft !== null && draft.kind === 'group' ? groupTemplate(draft.templateId) : null
  const members = draft === null ? [] : draftMembers(draft)
  const memberless = draft !== null && isMemberlessDraft(draft)

  if (layingOut !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="helper-grid-cells">
        <p className="text-caption text-foreground-muted">{t('helper.step.camera.gridCells')}</p>
        <CameraGridLayoutEditor deviceId={layingOut} />
        <div className="mt-auto flex shrink-0 flex-wrap gap-2">
          <Button data-testid="helper-grid-done" onClick={() => onOpenDevice?.(layingOut)}>
            {t('helper.gridDone')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={fillHeight ? 'flex min-h-0 flex-1 flex-col gap-3' : 'flex flex-col gap-3'}
      data-testid="helper-wizard"
    >
      {created !== null && (
        <p role="status" className="text-xs text-foreground" data-testid="helper-created">
          <Trans
            i18nKey="helper.created"
            values={{
              name: created.name === '' ? t('helper.newHelper') : created.name,
            }}
            components={{
              device: (
                <Link
                  to={devicePath(created.deviceId)}
                  className="text-primary-text hover:underline"
                />
              ),
            }}
          />
        </p>
      )}
      <p className="text-caption text-foreground-muted">{t(stepCopy(step, draft))}</p>
      {step === 'template' && (
        <HelperTemplatePicker onPick={pick} onDevice={onDevice} onPreset={onPreset} />
      )}
      {step === 'form' && (
        <div
          className={
            fillHeight
              ? 'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto'
              : 'flex flex-col gap-3'
          }
          data-testid="helper-form"
        >
          {draft?.kind === 'group' && template !== null && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {template.family === 'actuator' && draft.active !== null ? (
                <label className="flex flex-col gap-1 text-caption">
                  {t('helper.criterion')}
                  <Select
                    aria-label={t('helper.criterion')}
                    data-testid="helper-criterion"
                    value={draft.active}
                    onChange={(event) => {
                      const next = ACTIVE_CRITERIA.find((item) => item === event.target.value)
                      if (next !== undefined) setDraft(withActive(draft, next))
                    }}
                    options={ACTIVE_CRITERIA.map((item) => ({
                      value: item,
                      label: t(`helper.active.${item}`),
                    }))}
                  />
                </label>
              ) : (
                <label className="flex flex-col gap-1 text-caption">
                  {t('helper.reducer')}
                  <Select
                    aria-label={t('helper.reducer')}
                    data-testid="helper-reducer"
                    value={draft.aggregate}
                    onChange={(event) => {
                      const next = template.aggregates.find((item) => item === event.target.value)
                      if (next !== undefined) setDraft(withAggregate(draft, next))
                    }}
                    options={template.aggregates.map((item) => ({
                      value: item,
                      label: t(`helper.aggregate.${item}`),
                    }))}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1 text-caption">
                {t('helper.name')}
                <Input
                  aria-label={t('helper.name')}
                  data-testid="helper-name"
                  value={draft.name}
                  onChange={(event) => setDraft(withName(draft, event.target.value))}
                />
              </label>
            </div>
          )}
          {draft?.kind === 'statistic' && <StatisticParameters draft={draft} onChange={setDraft} />}
          {draft?.kind === 'integral' && <IntegralParameters draft={draft} onChange={setDraft} />}
          {draft?.kind === 'threshold' && <ThresholdParameters draft={draft} onChange={setDraft} />}
          {draft?.kind === 'derivative' && (
            <DerivativeParameters draft={draft} onChange={setDraft} />
          )}
          {draft?.kind === 'arithmetic' && (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              data-testid="helper-math-parameters"
            >
              <NameField name={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
            </div>
          )}
          {draft !== null && isCameraDraft(draft) && (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              data-testid="helper-camera-parameters"
            >
              <NameField name={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
              {draft.kind === 'crop' && <CropCameraFields draft={draft} onChange={setDraft} />}
              {draft.kind === 'terminal' && (
                <TerminalCameraPicker
                  value={draft.terminalId}
                  ownBlockId={null}
                  onChange={(terminalId) => setDraft({ ...draft, terminalId })}
                />
              )}
            </div>
          )}
          {draft?.kind === 'input' && <InputParameters draft={draft} onChange={setDraft} />}
          {draft?.kind === 'expression' && (
            <ExpressionParameters draft={draft} onChange={setDraft} />
          )}
          {draft !== null && !memberless && (
            <div
              className={fillHeight ? 'flex min-h-80 flex-1 flex-col gap-3' : 'flex flex-col gap-3'}
              data-testid="helper-members"
            >
              {request !== null && (
                <SourceSelector
                  kind="members"
                  request={request}
                  enabled
                  fillHeight={fillHeight}
                  members={members}
                  onMembersChange={(next) => setDraft(withDraftMembers(draft, next))}
                  onRefuse={(reason) =>
                    setRefusals(
                      reason === null
                        ? []
                        : [
                            {
                              path: 'helper.members',
                              code: 'member-constraint',
                              message: t('helper.maxMembers', {
                                max: reason.max,
                              }),
                            },
                          ],
                    )
                  }
                />
              )}
              {draft?.kind === 'expression' && (
                <ExpressionEditor draft={draft} onChange={setDraft} />
              )}
              {(draft?.kind === 'arithmetic' || draft?.kind === 'threshold') && (
                <p className="text-caption text-foreground-muted" data-testid="helper-math-hint">
                  {t(mathMembersHint(draft))}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      <RefusalList lines={refusals} />
      <div
        className={fillHeight ? 'mt-auto flex shrink-0 flex-wrap gap-2' : 'flex flex-wrap gap-2'}
      >
        {step === 'form' && draft !== null && purpose === 'edit' && (
          <Button
            data-testid="helper-save"
            disabled={!canSaveDraft(draft) || busy}
            onClick={() => save('open')}
          >
            {pressed === 'open' ? t('helper.saving') : t('helper.save')}
          </Button>
        )}
        {step === 'form' && draft !== null && purpose === 'create' && (
          <>
            <Button
              data-testid="helper-save-open"
              disabled={!canSaveDraft(draft) || busy}
              onClick={() => save('open')}
            >
              {pressed === 'open' ? t('helper.saving') : t('helper.saveOpen')}
            </Button>
            <Button
              variant="outline"
              data-testid="helper-save-more"
              disabled={!canSaveDraft(draft) || busy}
              onClick={() => save('again')}
            >
              {pressed === 'again' ? t('helper.saving') : t('helper.saveMore')}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

interface NumberFieldProps {
  readonly label: string
  readonly testId: string
  readonly value: string
  readonly onValue: (text: string) => void
}

function NumberField({ label, testId, value, onValue }: NumberFieldProps): ReactNode {
  return (
    <label className="flex flex-col gap-1 text-caption">
      {label}
      <Input
        type="number"
        min={0}
        step="any"
        aria-label={label}
        data-testid={testId}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
    </label>
  )
}

function StatisticParameters({
  draft,
  onChange,
}: {
  readonly draft: StatisticFormDraft
  readonly onChange: (draft: StatisticFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  const rolling = draft.window.kind === 'rolling'
  return (
    <div
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      data-testid="helper-statistic-parameters"
    >
      <Field label={t('helper.stat')}>
        <Select
          aria-label={t('helper.stat')}
          data-testid="helper-stat"
          value={draft.stat}
          onChange={(event) => {
            const stat = STATISTIC_STATS.find((item) => item === event.target.value)
            if (stat !== undefined) onChange({ ...draft, stat })
          }}
          options={STATISTIC_STATS.map((item) => ({
            value: item,
            label: t(`helper.statName.${item}`),
          }))}
        />
      </Field>
      <Field label={t('helper.range')}>
        <Select
          aria-label={t('helper.range')}
          data-testid="helper-range-kind"
          value={draft.window.kind}
          onChange={(event) => {
            if (event.target.value === 'calendar')
              onChange({
                ...draft,
                window: { kind: 'calendar', period: 'today' },
              })
            if (event.target.value === 'rolling')
              onChange({ ...draft, window: { kind: 'rolling', span: '24h' } })
          }}
          options={[
            { value: 'rolling', label: t('helper.rangeKind.rolling') },
            { value: 'calendar', label: t('helper.rangeKind.calendar') },
          ]}
        />
      </Field>
      {rolling ? (
        <Field label={t('helper.span')}>
          <Select
            aria-label={t('helper.span')}
            data-testid="helper-span"
            value={draft.window.span}
            onChange={(event) => {
              const span = ROLLING_SPANS.find((item) => item === event.target.value)
              if (span !== undefined) onChange({ ...draft, window: rollingWindow(span, draft) })
            }}
            options={ROLLING_SPANS.map((item) => ({
              value: item,
              label: t(`helper.spanName.${item}`),
            }))}
          />
        </Field>
      ) : (
        <Field label={t('helper.period')}>
          <Select
            aria-label={t('helper.period')}
            data-testid="helper-period"
            value={draft.window.period}
            onChange={(event) => {
              const period = CALENDAR_PERIODS.find((item) => item === event.target.value)
              if (period !== undefined) onChange({ ...draft, window: { kind: 'calendar', period } })
            }}
            options={CALENDAR_PERIODS.map((item) => ({
              value: item,
              label: t(`helper.periodName.${item}`),
            }))}
          />
        </Field>
      )}
      {draft.window.kind === 'rolling' && draft.window.span === 'custom' && (
        <Field label={t('helper.customMinutes')}>
          <Input
            aria-label={t('helper.customMinutes')}
            data-testid="helper-custom-minutes"
            inputMode="numeric"
            value={
              draft.window.customMinutes === undefined ? '' : String(draft.window.customMinutes)
            }
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10)
              onChange({
                ...draft,
                window: {
                  kind: 'rolling',
                  span: 'custom',
                  ...(Number.isFinite(parsed) ? { customMinutes: parsed } : {}),
                },
              })
            }}
          />
        </Field>
      )}
      <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
    </div>
  )
}

function rollingWindow(span: RollingSpan, draft: StatisticFormDraft): StatisticFormDraft['window'] {
  if (span !== 'custom') return { kind: 'rolling', span }
  const minutes = draft.window.kind === 'rolling' ? draft.window.customMinutes : undefined
  return minutes === undefined
    ? { kind: 'rolling', span }
    : { kind: 'rolling', span, customMinutes: minutes }
}

function IntegralParameters({
  draft,
  onChange,
}: {
  readonly draft: IntegralFormDraft
  readonly onChange: (draft: IntegralFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="helper-integral-parameters">
      <Field label={t('helper.reset')}>
        <Select
          aria-label={t('helper.reset')}
          data-testid="helper-reset"
          value={draft.reset}
          onChange={(event) => {
            const reset = RESET_PERIODS.find((item) => item === event.target.value)
            if (reset !== undefined) onChange({ ...draft, reset })
          }}
          options={RESET_PERIODS.map((item) => ({
            value: item,
            label: t(`helper.resetName.${item}`),
          }))}
        />
      </Field>
      <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
    </div>
  )
}

const MS_PER_SECOND = 1000

function ThresholdParameters({
  draft,
  onChange,
}: {
  readonly draft: ThresholdFormDraft
  readonly onChange: (draft: ThresholdFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  const reversed = draft.low > draft.high
  return (
    <div
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      data-testid="helper-threshold-parameters"
    >
      <SignedField
        label={t('helper.highEdge')}
        testId="helper-high"
        value={draft.high}
        onValue={(high) => onChange({ ...draft, high })}
      />
      <SignedField
        label={t('helper.lowEdge')}
        testId="helper-low"
        value={draft.low}
        onValue={(low) => onChange({ ...draft, low })}
      />
      <NumberField
        label={t('helper.onDelay')}
        testId="helper-on-delay"
        value={String(draft.onForMs / MS_PER_SECOND)}
        onValue={(text) => {
          const ms = msFromSeconds(text)
          if (ms !== null) onChange({ ...draft, onForMs: ms })
        }}
      />
      <NumberField
        label={t('helper.offDelay')}
        testId="helper-off-delay"
        value={String(draft.offForMs / MS_PER_SECOND)}
        onValue={(text) => {
          const ms = msFromSeconds(text)
          if (ms !== null) onChange({ ...draft, offForMs: ms })
        }}
      />
      <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
      {reversed && (
        <p role="alert" className="text-xs text-danger sm:col-span-2" data-testid="helper-edges">
          {t('helper.edgesReversed')}
        </p>
      )}
    </div>
  )
}

function msFromSeconds(text: string): number | null {
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0) return null
  return Math.round(value * MS_PER_SECOND)
}

function SignedField({
  label,
  testId,
  value,
  onValue,
}: {
  readonly label: string
  readonly testId: string
  readonly value: number
  readonly onValue: (value: number) => void
}): ReactNode {
  return (
    <label className="flex flex-col gap-1 text-caption">
      {label}
      <Input
        type="number"
        step="any"
        aria-label={label}
        data-testid={testId}
        value={String(value)}
        onChange={(event) => {
          const parsed = Number(event.target.value)
          if (event.target.value !== '' && Number.isFinite(parsed)) onValue(parsed)
        }}
      />
    </label>
  )
}

function DerivativeParameters({
  draft,
  onChange,
}: {
  readonly draft: DerivativeFormDraft
  readonly onChange: (draft: DerivativeFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      data-testid="helper-derivative-parameters"
    >
      <Field label={t('helper.span')}>
        <Select
          aria-label={t('helper.span')}
          data-testid="helper-span"
          value={draft.window.span}
          onChange={(event) => {
            const span = ROLLING_SPANS.find((item) => item === event.target.value)
            if (span === undefined) return
            onChange({
              ...draft,
              window:
                span === 'custom'
                  ? {
                      kind: 'rolling',
                      span,
                      customMinutes: draft.window.customMinutes ?? 60,
                    }
                  : { kind: 'rolling', span },
            })
          }}
          options={ROLLING_SPANS.map((item) => ({
            value: item,
            label: t(`helper.spanName.${item}`),
          }))}
        />
      </Field>
      {draft.window.span === 'custom' && (
        <Field label={t('helper.customMinutes')}>
          <Input
            aria-label={t('helper.customMinutes')}
            data-testid="helper-custom-minutes"
            inputMode="numeric"
            value={
              draft.window.customMinutes === undefined ? '' : String(draft.window.customMinutes)
            }
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10)
              onChange({
                ...draft,
                window: {
                  kind: 'rolling',
                  span: 'custom',
                  ...(Number.isFinite(parsed) ? { customMinutes: parsed } : {}),
                },
              })
            }}
          />
        </Field>
      )}
      <Field label={t('helper.per')}>
        <Select
          aria-label={t('helper.per')}
          data-testid="helper-per"
          value={draft.per}
          onChange={(event) => {
            const per = DERIVATIVE_UNITS.find((item) => item === event.target.value)
            if (per !== undefined) onChange({ ...draft, per })
          }}
          options={DERIVATIVE_UNITS.map((item) => ({
            value: item,
            label: t(`helper.perName.${item}`),
          }))}
        />
      </Field>
      <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
    </div>
  )
}

function ExpressionParameters({
  draft,
  onChange,
}: {
  readonly draft: ExpressionFormDraft
  readonly onChange: (draft: ExpressionFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      data-testid="helper-expression-parameters"
    >
      <Field label={t('helper.exprOutput')}>
        <Select
          aria-label={t('helper.exprOutput')}
          data-testid="helper-expr-output"
          value={draft.output}
          onChange={(event) => {
            const output = EXPRESSION_OUTPUTS.find((item) => item === event.target.value)
            if (output !== undefined) onChange({ ...draft, output })
          }}
          options={EXPRESSION_OUTPUTS.map((item) => ({
            value: item,
            label: t(`helper.exprOutputName.${item}`),
          }))}
        />
      </Field>
      <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
      <p
        className="text-caption text-foreground-muted sm:col-span-2"
        data-testid="helper-stale-note"
      >
        {t('helper.detail.expressionStale')}
      </p>
    </div>
  )
}

/** The picked readings as named inputs, and the expression that uses them. */
function ExpressionEditor({
  draft,
  onChange,
}: {
  readonly draft: ExpressionFormDraft
  readonly onChange: (draft: ExpressionFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  if (draft.inputs.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-testid="helper-expression-editor">
      <ul className="flex flex-col gap-1">
        {draft.inputs.map((input, index) => (
          <li
            key={`${input.member.source.addonId}/${input.member.source.stableId}/${input.member.cap}.${input.member.fieldPath}`}
            className="flex items-center gap-2 text-caption"
          >
            <Input
              className="w-24 font-mono"
              aria-label={t('helper.inputName')}
              data-testid={`helper-input-name-${index}`}
              value={input.name}
              onChange={(event) =>
                onChange({
                  ...draft,
                  inputs: draft.inputs.map((item, at) =>
                    at === index ? { ...item, name: event.target.value } : item,
                  ),
                })
              }
            />
            <span className="truncate text-foreground-muted">
              {input.member.source.stableId} · {input.member.cap}.{input.member.fieldPath}
            </span>
          </li>
        ))}
      </ul>
      <ExpressionInput
        label={t('helper.expr')}
        value={draft.expr}
        bindings={draft.inputs.map((input) => input.name)}
        onChange={(expr) => onChange({ ...draft, expr })}
      />
    </div>
  )
}

function InputParameters({
  draft,
  onChange,
}: {
  readonly draft: InputFormDraft
  readonly onChange: (draft: InputFormDraft) => void
}): ReactNode {
  const { t } = useTranslation()
  const reading = inputDraftProblems(draft)
  const text = (
    key:
      | 'min'
      | 'max'
      | 'step'
      | 'unit'
      | 'numberInitial'
      | 'maxLength'
      | 'textInitial'
      | 'datetimeInitial',
    label: string,
    type?: 'number',
  ): ReactNode => (
    <Field label={label}>
      <Input
        type={type}
        step={type === 'number' ? 'any' : undefined}
        aria-label={label}
        data-testid={`helper-input-${key}`}
        value={draft[key]}
        onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
      />
    </Field>
  )
  const options = draft.options
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return (
    <div className="flex flex-col gap-2" data-testid="helper-input-parameters">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <NameField name={draft.name} onChange={(name) => onChange({ ...draft, name })} />
        {draft.variant === 'toggle' && (
          <Field label={t('helper.input.initial')}>
            <Select
              aria-label={t('helper.input.initial')}
              data-testid="helper-input-on"
              value={draft.on ? 'on' : 'off'}
              onChange={(event) => onChange({ ...draft, on: event.target.value === 'on' })}
              options={[
                { value: 'off', label: t('helper.off') },
                { value: 'on', label: t('helper.on') },
              ]}
            />
          </Field>
        )}
        {draft.variant === 'number' && (
          <>
            {text('min', t('helper.input.min'), 'number')}
            {text('max', t('helper.input.max'), 'number')}
            {text('step', t('helper.input.stepSize'), 'number')}
            {text('unit', t('helper.input.unit'))}
            {text('numberInitial', t('helper.input.initialOptional'), 'number')}
          </>
        )}
        {draft.variant === 'select' && (
          <>
            <Field label={t('helper.input.options')}>
              <Textarea
                aria-label={t('helper.input.options')}
                data-testid="helper-input-options"
                rows={4}
                value={draft.options}
                onChange={(event) => onChange({ ...draft, options: event.target.value })}
              />
            </Field>
            <Field label={t('helper.input.initial')}>
              <Select
                aria-label={t('helper.input.initial')}
                data-testid="helper-input-select-initial"
                value={
                  options.includes(draft.selectInitial) ? draft.selectInitial : (options[0] ?? '')
                }
                onChange={(event) => onChange({ ...draft, selectInitial: event.target.value })}
                options={options.map((option) => ({
                  value: option,
                  label: option,
                }))}
              />
            </Field>
          </>
        )}
        {draft.variant === 'text' && (
          <>
            {text('maxLength', t('helper.input.maxLength'), 'number')}
            {text('textInitial', t('helper.input.initialOptional'))}
          </>
        )}
        {draft.variant === 'datetime' && (
          <>
            <Field label={t('helper.input.mode')}>
              <Select
                aria-label={t('helper.input.mode')}
                data-testid="helper-input-mode"
                value={draft.mode}
                onChange={(event) => {
                  const mode = datetimeModes().find((item) => item === event.target.value)
                  if (mode !== undefined) onChange({ ...draft, mode, datetimeInitial: '' })
                }}
                options={datetimeModes().map((mode) => ({
                  value: mode,
                  label: t(`helper.input.modes.${mode}`),
                }))}
              />
            </Field>
            {text('datetimeInitial', t(`helper.input.initialFormat.${draft.mode}`))}
          </>
        )}
      </div>
      {!reading.ok && <RefusalList lines={reading.lines} />}
    </div>
  )
}

function NameField({
  name,
  onChange,
}: {
  readonly name: string
  readonly onChange: (name: string) => void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <Field label={t('helper.name')}>
      <Input
        aria-label={t('helper.name')}
        data-testid="helper-name"
        value={name}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  )
}

function mathMembersHint(draft: HelperDraft): string {
  if (draft.kind === 'arithmetic') return `helper.hint.${draft.op}`
  return 'helper.hint.threshold'
}

function stepCopy(step: WizardStep, draft: HelperDraft | null): string {
  if (step === 'template' || draft === null) return 'helper.step.template'
  if (draft.kind === 'input') return `helper.input.step.${draft.variant}`
  if (isCameraDraft(draft)) return `helper.step.camera.${draft.kind}`
  if (
    draft.kind === 'threshold' ||
    draft.kind === 'arithmetic' ||
    draft.kind === 'expression' ||
    draft.kind === 'derivative'
  ) {
    return `helper.step.math.${draft.kind}.form`
  }
  if (draft.kind === 'statistic' || draft.kind === 'integral') return 'helper.step.historyForm'
  return 'helper.step.form'
}

function Field({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <label className="flex flex-col gap-1 text-caption">
      {label}
      {children}
    </label>
  )
}
