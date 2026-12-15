/**
 * ConditionsSection — what makes THIS kind of rule fire.
 *
 * The descriptors come from `conditionsForSection('conditions', …)`: no device
 * scope (its own sub-screen), never another kind's discriminator, and not the
 * detection source nor the zone crossing (the Advanced section's). Every one
 * of them is ALWAYS visible (operator, 2026-10-01: no "show advanced" toggle).
 * A confirmed admin also gets the dry-run of the unsaved draft, at the bottom.
 */
import { isNewRuleDraft } from '../../form/rule-draft.js'
import { useKitTheme } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { Text, View } from 'react-native'
import { useNcT } from '../../use-nc-t.js'
import { systemFamilyOfKind } from '@dominevo/types/client'

import { SPACING } from '../../nc-tokens.js'
import { useNcConditionTaxonomy } from '../editor-data.js'
import { useAdminVerdict } from '../editor-data.js'
import { ConditionForm } from '../ConditionForm.js'
import {
  conditionsForSection,
  editorSectionLabelKey,
  kindBlurbKey,
} from '../../form/rule-editor-sections.js'
import type { NcConditionDescriptor } from '../../form/nc-wire.js'
import type { RuleSectionProps } from './section-props.js'
import { ScheduleTimeZoneField } from './ScheduleTimeZoneField.js'
import { formToActions } from '../../form/rule-action-form.js'
import { actionStepsResolver } from '../../form/listed-actions.js'
import { useActionsList } from '../editor-data.js'
import { formScopedDeviceIds, ruleScopeExceptOffered } from '../../form/rule-scope-form.js'
import { ruleScopeList, type RuleScopeDraft } from '../../form/rule-scope-model.js'
import type { ConditionFormScopes } from '../ConditionForm.js'
import type { NcRuleFormState } from '../../form/rule-editor.js'
import { isStateSummaryForm } from '../../form/system-event-delivery.js'
import { SectionLabel } from '../../ui/SectionLabel.js'
import { canDryRun, canTestNow } from '../../form/rule-test-result.js'
import { RuleDryRunCard, RuleTestNowCard } from '../RuleTestCards.js'

/** The form's scope drafts over string ids — the ones this section binds. */
type ScopeDraftKey = {
  [K in keyof NcRuleFormState]: NcRuleFormState[K] extends RuleScopeDraft<string> ? K : never
}[keyof NcRuleFormState]

export function ConditionsSection({ draft, patch, kind, catalog, rule }: RuleSectionProps) {
  const t = useNcT()
  const { colors } = useKitTheme()
  const taxonomyQuery = useNcConditionTaxonomy()
  const verdict = useAdminVerdict()
  const form = draft.form

  // A SUMMARY rule is sent on its summary schedule (D647): the active-hours
  // schedule is not one of its controls (and a save neither sends nor keeps it).
  const summary = isStateSummaryForm(form)
  const ids = useMemo(
    () =>
      new Set(
        conditionsForSection('conditions', kind, form.delivery, catalog)
          .map((d) => d.id)
          .filter((id) => !summary || id !== 'schedule'),
      ),
    [kind, form.delivery, catalog, summary],
  )
  // No blurb row at all for a kind without one — never an empty line.
  const blurb = t(kindBlurbKey(kind), { defaultValue: '' })
  // Each scope is ONE field over its include / exclude pair (D641), bound to
  // the form's draft — never to `conditions`.
  const savedHad = (key: ScopeDraftKey): boolean =>
    draft.baseline[key].mode === form[key].mode && ruleScopeList(draft.baseline[key]).length > 0
  const scopes: ConditionFormScopes = {
    classes: {
      draft: form.classScope,
      onChange: (next) => patch({ classScope: next }),
      exceptOffered: ruleScopeExceptOffered(catalog, 'classesExclude', form.delivery, kind),
      savedHad: savedHad('classScope'),
    },
    zones: {
      draft: form.zoneScope,
      onChange: (next) => patch({ zoneScope: next }),
      exceptOffered: ruleScopeExceptOffered(catalog, 'zonesExclude', form.delivery, kind),
      savedHad: savedHad('zoneScope'),
      deviceScope: form.deviceScope,
    },
    identities: {
      draft: form.identityScope,
      onChange: (next) => patch({ identityScope: next }),
      exceptOffered: ruleScopeExceptOffered(catalog, 'identitiesExclude', form.delivery, kind),
    },
    labels: {
      draft: form.labelScope,
      onChange: (next) => patch({ labelScope: next }),
      // The hub has no label exclusion.
      exceptOffered: false,
    },
  }
  const deviceIds = formScopedDeviceIds(form)
  // The alarm half of "Notify when"'s never-fires warning (D640 × D630).
  // An Action id proves membership only through `actions.list`
  // (admin-only read) — the admin's `actionStepsOf`.
  const listedActions = useActionsList(verdict === 'admin').data
  const actions = formToActions(form.actions).actions
  const alarmActions = {
    ...(actions !== undefined ? { actions } : {}),
    ...(listedActions !== undefined ? { actionStepsOf: actionStepsResolver(listedActions) } : {}),
  }

  const conditionForm = (
    <ConditionForm
      catalog={catalog}
      delivery={form.delivery}
      kind={kind}
      conditions={form.conditions}
      savedConditions={draft.baseline.conditions}
      schedule={form.schedule}
      taxonomy={taxonomyQuery.data}
      onConditionsChange={(next) => patch({ conditions: next })}
      onScheduleChange={(next) => patch({ schedule: next })}
      includeDescriptor={(descriptor: NcConditionDescriptor) => ids.has(descriptor.id)}
      systemFamily={systemFamilyOfKind(kind)}
      scopes={scopes}
      deviceIds={deviceIds}
      alarmActions={alarmActions}
      summary={summary}
      isNewRule={isNewRuleDraft(draft)}
    />
  )

  return (
    <View style={{ gap: SPACING.lg }} testID="rule-conditions-section">
      <SectionLabel inset>{t(editorSectionLabelKey('conditions', kind))}</SectionLabel>
      {blurb.length > 0 ? (
        <Text
          style={{
            color: colors.foregroundSubtle,
            fontSize: 12,
            lineHeight: 17,
            paddingHorizontal: SPACING.xs,
          }}
        >
          {blurb}
        </Text>
      ) : null}
      {conditionForm}

      {/* The zone the active-hours windows are read in. A scheduled-summary
          rule ignores them; its send-time zone lives with its delivery. */}
      {!summary && form.schedule !== undefined ? (
        <ScheduleTimeZoneField
          schedule={form.schedule}
          onChange={(next) => patch({ schedule: next })}
        />
      ) : null}

      {/* Admin tests: the dry-run of the unsaved draft, and Test now of the saved rule. */}
      {canDryRun(verdict, kind) ? <RuleDryRunCard form={form} rule={rule} catalog={catalog} /> : null}
      {canTestNow(verdict, rule?.readOnly === true, rule) ? <RuleTestNowCard rule={rule} /> : null}
    </View>
  )
}
