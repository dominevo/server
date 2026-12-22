/**
 * "Replaces these rules" — the rules this one stands in for, the wait a covered
 * match gives this rule to fire, and how long the covered rule then stays
 * quiet. The times appear once a rule is picked; a covered rule shows who
 * replaces it.
 */
import { Section } from '@dominevo/viewer-kit'
import { View } from 'react-native'
import {
  NC_REPLACES_SILENCE_DEFAULT_SEC,
  NC_REPLACES_SILENCE_MAX_SEC,
  NC_REPLACES_WAIT_DEFAULT_SEC,
  NC_REPLACES_WAIT_MAX_SEC,
  NC_REPLACES_WAIT_MIN_SEC,
} from '@dominevo/types'
import { useNcT } from '../../use-nc-t.js'
import { ChipMultiselect } from '../../ui/ChipMultiselect.js'
import { StepperRow } from '../../ui/StepperRow.js'
import { SPACING } from '../../nc-tokens.js'
import { useNcRuleList } from '../editor-data.js'
import { Hint } from './SectionHint.js'
import type { RuleSectionProps } from './section-props.js'

const EDITOR = 'v2.nc.rules.editor'
const TIME_STEP_SEC = 5

export function ReplacesFields({ draft, patch, rule }: RuleSectionProps) {
  const t = useNcT()
  const form = draft.form
  const rules = useNcRuleList().data ?? []
  const ownId = rule?.id
  // A rule this person may not edit (an admin's, shared) is not offered; one already linked stays
  // listed so it can be seen and kept or dropped.
  const options = rules
    .filter((r) => r.id !== ownId && (r.readOnly !== true || form.replacesRuleIds.includes(r.id)))
    .map((r) => ({ value: r.id, label: r.name }))
  const replacedBy =
    ownId === undefined ? [] : rules.filter((r) => r.replaces?.ruleIds.includes(ownId))
  if (options.length === 0 && replacedBy.length === 0) return null
  const toggle = (id: string): void =>
    patch({
      replacesRuleIds: form.replacesRuleIds.includes(id)
        ? form.replacesRuleIds.filter((x) => x !== id)
        : [...form.replacesRuleIds, id],
    })
  return (
    <Section title={t(`${EDITOR}.replacesLabel`)}>
      {options.length > 0 ? (
        <View style={{ paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md }}>
          <ChipMultiselect<string>
            options={options}
            selected={form.replacesRuleIds}
            onToggle={toggle}
          />
        </View>
      ) : null}
      {form.replacesRuleIds.length > 0 ? (
        <>
          <StepperRow
            label={t(`${EDITOR}.replacesWaitLabel`)}
            value={form.replacesWaitSec ?? NC_REPLACES_WAIT_DEFAULT_SEC}
            min={NC_REPLACES_WAIT_MIN_SEC}
            max={NC_REPLACES_WAIT_MAX_SEC}
            step={TIME_STEP_SEC}
            onChange={(next) => patch({ replacesWaitSec: next })}
          />
          <StepperRow
            label={t(`${EDITOR}.replacesSilenceLabel`)}
            value={form.replacesSilenceSec ?? NC_REPLACES_SILENCE_DEFAULT_SEC}
            min={0}
            max={NC_REPLACES_SILENCE_MAX_SEC}
            step={TIME_STEP_SEC}
            onChange={(next) => patch({ replacesSilenceSec: next })}
          />
        </>
      ) : null}
      <Hint text={t(`${EDITOR}.replacesHint`)} last={replacedBy.length === 0} />
      {replacedBy.length > 0 ? (
        <Hint
          text={t(`${EDITOR}.replacedBy`, { names: replacedBy.map((r) => r.name).join(', ') })}
          last
        />
      ) : null}
    </Section>
  )
}
