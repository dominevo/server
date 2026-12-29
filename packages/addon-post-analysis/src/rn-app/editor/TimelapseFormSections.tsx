/**
 * TimelapseFormSections — the body of the timelapse editor: every field a scheduled timelapse rule has, in
 * the admin editor's order (Rule · Cameras · Window · Sampling · Message · Notification · Targets).
 *
 * A timelapse is a different animal from an `NcRule` and the form says so: it has no trigger, no
 * conditions and no media policy, because it fires on a SCHEDULE WINDOW BOUNDARY and produces a video it
 * assembled itself from recorded footage. Three optional fields have an ABSENT state that is a value (see
 * `timelapse-form.ts`): the dense cadence and the minimum dwell use the clearable stepper, whose "—" is
 * "automatic" / "no minimum"; an empty caption is the hub's default caption; no counted class is every class.
 */
import {
  DEFAULT_TIMELAPSE_PREVIEW_TEXT,
  ruleOpensOnBlocks,
  TIMELAPSE_OPENS_ON,
} from '@dominevo/types/client'
import type { TimelapsePreviewMode } from '@dominevo/types'
import { Section, ToggleRow } from '@dominevo/viewer-kit'
import React from 'react'
import { View } from 'react-native'

import { SPACING } from '../nc-tokens.js'
import { useNcT } from '../use-nc-t.js'
import { CAMERA_REQUIRES, deviceIdsOf, pickedDevices } from '../form/picked-devices.js'
import { pickerForCondition } from '../form/condition-taxonomy.js'
import type {
  NcTemplateField,
  NcTemplateVarContext,
  NcTemplateVarDescriptor,
} from '../form/nc-wire.js'
import type { TargetsReadState } from '../form/save-gate.js'
import type { UnlistedTargetNote } from '../form/target-ownership.js'
import { varsForContext } from '../form/template-field.js'
import {
  timelapseDerivedDenseCadence,
  TIMELAPSE_CADENCE_MAX_SEC,
  TIMELAPSE_CADENCE_MIN_SEC,
  TIMELAPSE_DENSE_MIN_SEC,
  TIMELAPSE_FRAMERATE_MAX,
  TIMELAPSE_FRAMERATE_MIN,
  TIMELAPSE_MIN_DWELL_MAX_SEC,
  TIMELAPSE_MIN_DWELL_MIN_SEC,
  TIMELAPSE_PRIORITY_MAX,
  TIMELAPSE_PRIORITY_MIN,
  type TimelapseFormProblem,
  type TimelapseFormState,
} from '../form/timelapse-form.js'
import { Hint } from '../ui/FieldHint.js'
import { NumericStepper } from '../ui/NumericStepper.js'
import { SectionLabel } from '../ui/SectionLabel.js'
import { SegmentedControl, type SegmentOption } from '../ui/SegmentedControl.js'
import { StepperRow } from '../ui/StepperRow.js'
import { ScheduleField, TagsInput, TaxonomyMultiSelect } from './ConditionField.js'
import { DeviceValueField } from './DeviceValueField.js'
import { useNcConditionTaxonomy, useNcTemplateCatalog } from './editor-data.js'
import { LabeledControl, Problem } from './FamilyFormBits.js'
import { OpensOnFields } from './OpensOnFields.js'
import { LabeledInput, TargetPicker, type RuleTargetOption } from './RuleFormFields.js'
import { TemplateField, TemplatePreview } from './TemplateField.js'

const T = 'v2.nc.timelapse'
/** The debug tools are never possible here, whatever its destinations have on. */
const OPENS_ON_BLOCKS = ruleOpensOnBlocks(TIMELAPSE_OPENS_ON, false)
/**
 * The taxonomy picker whose vocabulary is the tracker's MACRO classes (`person`, `vehicle`, `animal`, …) —
 * exactly the names `reportClasses` counts, which is why it is borrowed from the occupancy condition.
 */
const REPORT_CLASSES_PICKER_ID = 'occupancy'
/** The admin editor's steps: 0.1 s for the dense cadence (its floor is the recording's frame interval), 0.5 s for the dwell. */
const DENSE_STEP_SEC = 0.1
const MIN_DWELL_STEP_SEC = 0.5
const CADENCE_STEP_SEC = 5

export interface TimelapseFormSectionsProps {
  readonly form: TimelapseFormState
  readonly update: (patch: Partial<TimelapseFormState>) => void
  /** Whether a refused save has asked for this problem to be shown. */
  readonly shows: (problem: TimelapseFormProblem) => boolean
  readonly targets: readonly RuleTargetOption[]
  readonly targetsReadState: TargetsReadState
  /** What to say about stored targets not in the caller's list; `undefined` = nothing, or not known. */
  readonly unlisted: UnlistedTargetNote | undefined
  /** The stored rule says "no caption at all" (`previewText: ''`). */
  readonly storedNoCaption: boolean
}

export function TimelapseFormSections({
  form,
  update,
  shows,
  targets,
  targetsReadState,
  unlisted,
  storedNoCaption,
}: TimelapseFormSectionsProps): React.JSX.Element {
  const t = useNcT()
  const templateCatalog = useNcTemplateCatalog()
  const taxonomyQuery = useNcConditionTaxonomy()

  const templateContext = (field: NcTemplateField): NcTemplateVarContext => ({
    family: 'timelapse',
    field,
  })
  const templateVarsFor = (
    field: NcTemplateField,
  ): readonly NcTemplateVarDescriptor[] | undefined =>
    templateCatalog.data ? varsForContext(templateCatalog.data, templateContext(field)) : undefined
  const classesPicker = pickerForCondition(REPORT_CLASSES_PICKER_ID, taxonomyQuery.data)
  // What the frame will carry: the typed caption, else the hub's default — except on a rule stored with NO
  // caption, which an empty box keeps.
  const typedCaption = form.previewText.trim()
  const captionShown =
    typedCaption.length > 0 ? typedCaption : storedNoCaption ? '' : DEFAULT_TIMELAPSE_PREVIEW_TEXT

  const previewOptions: readonly SegmentOption<TimelapsePreviewMode>[] = [
    { value: 'image', label: t(`${T}.preview.image`) },
    { value: 'gif', label: t(`${T}.preview.gif`) },
  ]

  return (
    <View style={{ gap: SPACING.xl }}>
      <Section title={t('v2.nc.rules.editor.section.rule')}>
        <LabeledInput
          label={t('v2.nc.rules.editor.nameLabel')}
          value={form.name}
          onChangeText={(next) => update({ name: next })}
          placeholder={t(`${T}.namePlaceholder`)}
          invalid={shows('name')}
        />
        <ToggleRow
          label={t(`${T}.enabledLabel`)}
          value={form.enabled}
          onValueChange={(next) => update({ enabled: next })}
          last
        />
      </Section>

      {/* One video per camera, so this is a real fan-out and not a filter — hence REQUIRED. */}
      <View style={{ gap: SPACING.lg }}>
        <SectionLabel inset>{t('v2.nc.rules.editor.section.devices')}</SectionLabel>
        <Hint text={t(`${T}.camerasHint`)} />
        <DeviceValueField
          kind="device"
          requires={CAMERA_REQUIRES}
          recentKey="timelapse-rule-cameras"
          value={pickedDevices(form.deviceIds)}
          onChange={(next) => update({ deviceIds: deviceIdsOf(next) })}
        />
        {shows('devices') ? <Problem text={t(`${T}.problem.devices`)} /> : null}
      </View>

      {/* REQUIRED: the boundaries ARE the rule — open clears the scratch, close assembles and delivers. */}
      <View style={{ gap: SPACING.lg }}>
        <SectionLabel inset>{t(`${T}.windowLabel`)}</SectionLabel>
        <Hint text={t(`${T}.windowHint`)} />
        <ScheduleField value={form.schedule} onChange={(next) => update({ schedule: next })} />
        {shows('schedule') ? <Problem text={t(`${T}.problem.schedule`)} /> : null}
      </View>

      <View style={{ gap: SPACING.lg }}>
        <Section title={t(`${T}.samplingLabel`)}>
          <StepperRow
            label={t(`${T}.cadenceLabel`)}
            value={form.cadenceSec}
            min={TIMELAPSE_CADENCE_MIN_SEC}
            max={TIMELAPSE_CADENCE_MAX_SEC}
            step={CADENCE_STEP_SEC}
            onChange={(next) => update({ cadenceSec: next })}
          />
          <StepperRow
            label={t(`${T}.framerateLabel`)}
            value={form.framerate}
            min={TIMELAPSE_FRAMERATE_MIN}
            max={TIMELAPSE_FRAMERATE_MAX}
            onChange={(next) => update({ framerate: next })}
            last
          />
        </Section>
        <LabeledControl label={t(`${T}.denseCadenceLabel`)} hint={t(`${T}.denseCadenceHint`)}>
          {/* Capped just under the base cadence: the hub refuses a dense rate that is not denser. */}
          <NumericStepper
            value={form.denseCadenceSec}
            min={TIMELAPSE_DENSE_MIN_SEC}
            max={Math.max(TIMELAPSE_DENSE_MIN_SEC, form.cadenceSec - TIMELAPSE_DENSE_MIN_SEC)}
            step={DENSE_STEP_SEC}
            start={timelapseDerivedDenseCadence(form.cadenceSec)}
            decimals={1}
            onChange={(next) => update({ denseCadenceSec: next })}
          />
          {shows('denseCadence') ? <Problem text={t(`${T}.problem.denseCadence`)} /> : null}
        </LabeledControl>
        <LabeledControl label={t(`${T}.minDwellLabel`)} hint={t(`${T}.minDwellHint`)}>
          <NumericStepper
            value={form.minDwellSec}
            min={TIMELAPSE_MIN_DWELL_MIN_SEC}
            max={TIMELAPSE_MIN_DWELL_MAX_SEC}
            step={MIN_DWELL_STEP_SEC}
            decimals={1}
            onChange={(next) => update({ minDwellSec: next })}
          />
          {shows('minDwell') ? <Problem text={t(`${T}.problem.minDwell`)} /> : null}
        </LabeledControl>
      </View>

      <View style={{ gap: SPACING.lg }}>
        <Section title={t(`${T}.messageLabel`)}>
          <TemplateField
            label={t('v2.nc.rules.editor.templateTitleLabel')}
            value={form.template.title}
            onChangeText={(next) => update({ template: { ...form.template, title: next } })}
            vars={templateVarsFor('title')}
            testID="timelapse-template-title"
          />
          <TemplateField
            label={t('v2.nc.rules.editor.templateBodyLabel')}
            value={form.template.body}
            onChangeText={(next) => update({ template: { ...form.template, body: next } })}
            vars={templateVarsFor('body')}
            multiline
            testID="timelapse-template-body"
          />
          <TemplateField
            label={t(`${T}.previewTextLabel`)}
            value={form.previewText}
            onChangeText={(next) => update({ previewText: next })}
            vars={templateVarsFor('previewText')}
            last
            testID="timelapse-preview-text"
          />
          <TemplatePreview
            context={templateContext('body')}
            title={form.template.title}
            body={form.template.body}
          />
          <TemplatePreview
            context={templateContext('previewText')}
            title=""
            body={captionShown}
            label={t(`${T}.captionPreviewLabel`)}
          />
        </Section>
        <Hint text={t(`${T}.messageHint`)} />
        {/* A rule stored with NO caption shows a blank box too — the hint must not claim the default caption for it. */}
        <Hint
          text={t(
            storedNoCaption && typedCaption.length === 0
              ? `${T}.previewTextNoneHint`
              : `${T}.previewTextHint`,
          )}
        />
        {shows('template') ? <Problem text={t(`${T}.problem.template`)} /> : null}
        {shows('previewText') ? <Problem text={t(`${T}.problem.previewText`)} /> : null}
        <LabeledControl label={t(`${T}.reportClassesLabel`)} hint={t(`${T}.reportClassesHint`)}>
          {/* Free text only when the hub has no vocabulary to offer — an unknown class name counts nothing. */}
          {classesPicker ? (
            <TaxonomyMultiSelect
              picker={classesPicker}
              value={form.reportClasses}
              onChange={(next) => update({ reportClasses: next })}
            />
          ) : (
            <TagsInput
              value={form.reportClasses}
              onChange={(next) => update({ reportClasses: next })}
            />
          )}
          {shows('reportClasses') ? <Problem text={t(`${T}.problem.reportClasses`)} /> : null}
        </LabeledControl>
      </View>

      <View style={{ gap: SPACING.lg }}>
        <SectionLabel inset>{t('v2.nc.rules.editor.section.notification')}</SectionLabel>
        <Section>
          <StepperRow
            label={t('v2.nc.rules.editor.priorityLabel')}
            value={form.priority}
            min={TIMELAPSE_PRIORITY_MIN}
            max={TIMELAPSE_PRIORITY_MAX}
            onChange={(next) => update({ priority: next })}
            last
          />
        </Section>
        <Hint text={t(`${T}.previewHint`)} />
        <SegmentedControl<TimelapsePreviewMode>
          options={previewOptions}
          value={form.previewMode}
          onChange={(next) => update({ previewMode: next })}
        />
        <OpensOnFields
          value={form.opensOn}
          blocks={OPENS_ON_BLOCKS}
          onChange={(next) => update({ opensOn: next })}
        />
      </View>

      <Section title={t('v2.nc.rules.editor.targetsLabel')}>
        <TargetPicker
          targets={targets}
          readState={targetsReadState}
          selected={form.targetIds}
          invalid={shows('targets')}
          unlisted={unlisted}
          onToggle={(id) =>
            update({
              targetIds: form.targetIds.includes(id)
                ? form.targetIds.filter((x) => x !== id)
                : [...form.targetIds, id],
            })
          }
        />
      </Section>
    </View>
  )
}
