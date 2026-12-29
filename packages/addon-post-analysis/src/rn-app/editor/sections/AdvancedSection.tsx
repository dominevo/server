/**
 * AdvancedSection — how often the rule may speak, how it can be silenced, and
 * the gates between a match and a notification:
 *
 *  - the detection source and the zone-crossing direction, where the kind
 *    uses them ({@link AdvancedConditionFields}, operator 2026-10-01);
 *  - the cooldown (`throttle.cooldownSec`; scope and granularity ride along);
 *  - what an opened notification shows first ({@link OpensOnFields});
 *  - the snooze BUTTONS the notification carries, and whether anyone may
 *    snooze the rule for everyone;
 *  - the AI confirm gate (`confirm`) — offered where the rule carries a picture
 *    to judge, or where one is already stored so it is never invisible.
 *
 * Burst grouping and wait-for-recognition are gone (D692): both are now the
 * trigger's "Immediate, grouped" choice, in the Rule section.
 *
 * Every rule of every kind has a cooldown, so this sub-screen is never empty.
 */
import { Section } from '@dominevo/viewer-kit'
import { View } from 'react-native'
import { useNcT } from '../../use-nc-t.js'

import { StepperRow } from '../../ui/StepperRow.js'
import { AdvancedConditionFields } from './AdvancedConditionFields.js'
import {
  NC_COOLDOWN_STEP_SEC,
  NC_COOLDOWN_UI_MAX_SEC,
  isSnoozeExempt,
} from '../../form/rule-field-choices.js'
import { formActionSteps } from '../../form/rule-action-form.js'
import { anyDebugTools } from '@dominevo/types/client'
import {
  eventRuleOpensOnBlocks,
  openedViewOf,
  opensOnDeviceIds,
} from '../../form/opens-on-model.js'
import {
  useActionsList,
  useAdminVerdict,
  useDevicesByIds,
  useNcTargetKinds,
  useNcTargets,
} from '../editor-data.js'
import { SPACING } from '../../nc-tokens.js'

import { Hint } from './SectionHint.js'
import { OpensOnFields } from '../OpensOnFields.js'
import { ReplacesFields } from './ReplacesFields.js'
import { SnoozeButtonsFields } from './SnoozeButtonsFields.js'
import type { RuleSectionProps } from './section-props.js'

const EDITOR = 'v2.nc.rules.editor'

export function AdvancedSection(props: RuleSectionProps) {
  const { draft, patch, overrides } = props
  const t = useNcT()
  const form = draft.form
  // Action ids resolve through `actions.list` (admin-only). Without that list
  // a step cannot prove it actuates the panel, as on the admin's list.
  const listedActions = useActionsList(useAdminVerdict() === 'admin').data ?? []
  // Which "Opens on" choices are possible: the type of the devices, and the debug tools of the notifiers.
  const devices = useDevicesByIds(opensOnDeviceIds(form)).data
  const opened = openedViewOf(useNcTargets().data ?? [], useNcTargetKinds().data)
  const debugOn = anyDebugTools(form.targetIds, overrides, opened)

  return (
    <View style={{ gap: SPACING.xl }}>
      <AdvancedConditionFields {...props} />

      <Section title={t(`${EDITOR}.throttleLabel`)}>
        <StepperRow
          label={t(`${EDITOR}.cooldownLabel`)}
          value={form.cooldownSec}
          min={0}
          max={Math.max(NC_COOLDOWN_UI_MAX_SEC, form.cooldownSec)}
          step={NC_COOLDOWN_STEP_SEC}
          onChange={(next) => patch({ cooldownSec: next })}
        />
        <Hint text={t(`${EDITOR}.cooldownHint`)} last />
      </Section>

      <OpensOnFields
        title={t(`${EDITOR}.opensOn.section`)}
        value={form.opensOn}
        blocks={eventRuleOpensOnBlocks(form, devices, debugOn)}
        onChange={(next) => patch({ opensOn: next })}
      />

      <ReplacesFields {...props} />

      <SnoozeButtonsFields
        snoozeOptions={form.snoozeOptions}
        snoozeAllowGlobal={form.snoozeAllowGlobal}
        exempt={isSnoozeExempt(form.conditions, formActionSteps(form.actions, listedActions))}
        onSnoozeOptions={(next) => patch({ snoozeOptions: next })}
        onSnoozeAllowGlobal={(next) => patch({ snoozeAllowGlobal: next })}
      />
    </View>
  )
}
