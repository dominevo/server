/**
 * RuleSection — name, trigger and targets.
 *
 * The trigger is a choice only on a DETECTION rule: Immediate, Immediate
 * grouped (D692 — one message with a mosaic, one picture per subject) or Track
 * end. `device-event` is the sensor kind now, so a sensor rule shows it fixed,
 * and every other kind's trigger is its definition — offering anything else
 * offers a way to break the rule silently. The grouped choice is UI-only: it is
 * saved as `immediate` plus `groupingSec` (`applyDeliveryChoice`), and offered
 * only where `ruleGroupingApplies` allows it (`deliveryChoicesFor`).
 *
 * "Notify users" is ADMIN-ONLY (the hub refuses a non-admin's change of
 * `targetUsers`), so it is drawn only once `auth.me` has CONFIRMED an admin.
 */
import { Section, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { Text, View } from 'react-native'
import { useNcT } from '../../use-nc-t.js'

import { SegmentedControl, type SegmentOption } from '../../ui/SegmentedControl.js'
import { StepperRow } from '../../ui/StepperRow.js'
import { LabeledInput, TargetPicker, targetOptionOf } from '../RuleFormFields.js'
import { editorSectionLabelKey } from '../../form/rule-editor-sections.js'
import {
  applyDeliveryChoice,
  deliveryChoiceOf,
  deliveryChoicesFor,
  parseDeliveryChoice,
  type NcDeliveryChoice,
} from '../../form/rule-editor.js'
import { ruleHasRecognitionScope } from '../../form/recognition-scope.js'
import { formScopedConditions } from '../../form/rule-scope-form.js'
import { NC_GROUPING_DEFAULT_SEC } from '@dominevo/types/client'
import { NC_GROUPING_STEPPER } from '../../form/rule-field-choices.js'
import { useNcTargets } from '../editor-data.js'
import {
  savedTargetIds,
  targetSaveContext,
  unlistedTargetNote,
} from '../../form/target-ownership.js'
import { targetsReadState } from '../../form/save-gate.js'
import { useAdminVerdict } from '../editor-data.js'

import { SPACING } from '../../nc-tokens.js'
import type { RuleSectionProps } from './section-props.js'
import { Hint } from './SectionHint.js'

const EDITOR = 'v2.nc.rules.editor'

export function RuleSection({ draft, patch, kind, rule }: RuleSectionProps) {
  const t = useNcT()
  const { colors } = useKitTheme()
  const targetsQuery = useNcTargets()
  const verdict = useAdminVerdict()
  const form = draft.form
  // A rule addressed only to users is valid — the red border is for NEITHER.
  // Targets are counted as the save will SEND them (m3): a non-admin's foreign
  // ids are dropped by it, so they do not address anyone.
  const targetContext = targetSaveContext(
    verdict,
    targetsQuery.data?.map((tgt) => tgt.id),
    rule?.targets ?? [],
  )
  const noAddressee =
    draft.saveAttempted &&
    savedTargetIds(form.targetIds, targetContext).length === 0 &&
    form.targetUsers.length === 0

  // The trigger CHOICES (D692). A stored detection rule on another trigger
  // (package-event) still shows it: a rule the operator cannot read is worse
  // than one they cannot re-author.
  const choice = deliveryChoiceOf(form)
  const grouped = choice === 'immediate-grouped'
  const choiceOptions: readonly SegmentOption<NcDeliveryChoice>[] = deliveryChoicesFor(form).map(
    (option) => ({
      value: option.value,
      label: t(`${EDITOR}.${option.labelKey}`),
    }),
  )
  const groupingSec = form.groupingSec ?? NC_GROUPING_DEFAULT_SEC
  const awaitsRecognition = ruleHasRecognitionScope(formScopedConditions(form))

  return (
    <View style={{ gap: SPACING.xl }}>
      <Section title={t(editorSectionLabelKey('rule', kind))}>
        <LabeledInput
          label={t('v2.nc.rules.editor.nameLabel')}
          value={form.name}
          onChangeText={(next) => patch({ name: next })}
          placeholder={t('v2.nc.rules.editor.namePlaceholder')}
          invalid={draft.saveAttempted && form.name.trim().length === 0}
        />
        <ToggleRow
          label={t('v2.nc.rules.editor.enabledLabel')}
          description={t('v2.nc.rules.editor.enabledHint')}
          value={form.enabled}
          onValueChange={(next) => patch({ enabled: next })}
          last
        />
      </Section>

      {kind === 'detection' ? (
        <Section title={t(`${EDITOR}.triggerLabel`)}>
          <View
            style={{
              paddingHorizontal: SPACING.xl,
              paddingVertical: SPACING.md,
            }}
          >
            <SegmentedControl<NcDeliveryChoice>
              options={choiceOptions}
              value={choice}
              // Through `applyDeliveryChoice` → `withDeliveryChange`: the
              // detection seed's pipeline source never follows the rule onto a
              // non-detection trigger, and a trigger that cannot group forgets
              // the window.
              onChange={(next) =>
                patch(applyDeliveryChoice(form, parseDeliveryChoice(next) ?? choice))
              }
            />
          </View>
          {grouped ? (
            <>
              <Hint text={t(`${EDITOR}.grouping.hint`, { n: groupingSec })} />
              <StepperRow
                label={t(`${EDITOR}.grouping.seconds`)}
                value={groupingSec}
                min={NC_GROUPING_STEPPER.min}
                max={NC_GROUPING_STEPPER.max}
                step={NC_GROUPING_STEPPER.step}
                onChange={(next) => patch({ groupingSec: next })}
                last
              />
              <Hint text={t(`${EDITOR}.grouping.minNote`)} last={!awaitsRecognition} />
              {awaitsRecognition ? (
                <Hint text={t(`${EDITOR}.grouping.scopedHint`, { n: groupingSec })} last />
              ) : null}
            </>
          ) : choice === 'immediate' && awaitsRecognition ? (
            // Plain Immediate with a name scope fires only on an event written
            // after recognition (D692 §3.7): said here, not discovered.
            <Hint text={t(`${EDITOR}.grouping.plainRecognitionHint`)} last />
          ) : null}
        </Section>
      ) : null}

      {kind === 'sensor' ? (
        <Text
          style={{
            color: colors.foregroundSubtle,
            fontSize: 12,
            lineHeight: 17,
            paddingHorizontal: SPACING.xs,
          }}
        >
          {t('v2.nc.rules.editor.fixedTrigger', {
            trigger: t('v2.nc.rules.editor.delivery.deviceEvent'),
          })}
        </Text>
      ) : null}

      <Section title={t('v2.nc.rules.editor.targetsLabel')}>
        <TargetPicker
          targets={(targetsQuery.data ?? []).map(targetOptionOf)}
          readState={targetsReadState(targetsQuery, form.targetIds)}
          bucketsUnavailable={targetsQuery.bucketsFailed}
          selected={form.targetIds}
          invalid={noAddressee}
          unlisted={
            rule
              ? unlistedTargetNote(
                  rule.targets,
                  targetsQuery.data?.map((tgt) => tgt.id),
                  verdict,
                )
              : undefined
          }
          onToggle={(id) =>
            patch({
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
