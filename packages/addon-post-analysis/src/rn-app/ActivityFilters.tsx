/**
 * ActivityFilters — the body of the timeline's Filters panel: search, then Kind, Rule, Sent to, Camera and
 * Status. Every chip is a local narrowing of what the timeline holds (the entries of the loaded days), and a
 * chip with a single option is not drawn.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { SearchField, KitScreenScroll } from '@dominevo/viewer-kit'
import { ActionButton } from './NcUi.js'
import { ChipMultiselect, type ChipOption } from './ui/ChipMultiselect.js'
import { SectionLabel } from './ui/SectionLabel.js'
import { activityFiltersActive, NO_ACTIVITY_FILTERS, type ActivityFilterState } from './activity-model.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export interface ActivityFilterOptions {
  readonly kinds: readonly ChipOption<string>[]
  readonly rules: readonly ChipOption<string>[]
  readonly targets: readonly ChipOption<string>[]
  readonly cameras: readonly ChipOption<string>[]
  readonly statuses: readonly ChipOption<string>[]
}

function toggled(list: readonly string[], value: string): readonly string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

export function ActivityFilters({
  state,
  options,
  onChange,
  onClose,
}: {
  readonly state: ActivityFilterState
  readonly options: ActivityFilterOptions
  readonly onChange: (next: ActivityFilterState) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNcT()
  const group = (
    title: string,
    choices: readonly ChipOption<string>[],
    selected: readonly string[],
    pick: (next: readonly string[]) => ActivityFilterState,
  ): React.JSX.Element | null =>
    choices.length < 2 ? null : (
      <View style={styles.group}>
        <SectionLabel>{title}</SectionLabel>
        <ChipMultiselect
          options={choices}
          selected={selected}
          onToggle={(value) => onChange(pick(toggled(selected, value)))}
        />
      </View>
    )
  return (
    <KitScreenScroll contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <SearchField
        value={state.search}
        onChange={(search) => onChange({ ...state, search })}
        placeholder={t('app.activity.search')}
        testID="nc-activity-search"
      />
      {group(t('app.activity.filterBy.kind'), options.kinds, state.kinds, (kinds) => ({ ...state, kinds }))}
      {group(t('app.activity.filterBy.rule'), options.rules, state.ruleIds, (ruleIds) => ({ ...state, ruleIds }))}
      {group(t('app.activity.filterBy.target'), options.targets, state.targetIds, (targetIds) => ({
        ...state,
        targetIds,
      }))}
      {group(t('app.activity.filterBy.camera'), options.cameras, state.deviceIds, (deviceIds) => ({
        ...state,
        deviceIds,
      }))}
      {group(t('app.activity.filterBy.status'), options.statuses, state.statuses, (statuses) => ({
        ...state,
        statuses,
      }))}
      <View style={styles.actions}>
        {activityFiltersActive(state) ? (
          <ActionButton label={t('app.activity.filterClear')} onPress={() => onChange(NO_ACTIVITY_FILTERS)} />
        ) : null}
        <ActionButton label={t('app.activity.filterDone')} tone="primary" onPress={onClose} />
      </View>
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({
  content: { padding: SPACING.xl, gap: SPACING['2xl'] },
  group: { gap: SPACING.md },
  actions: { flexDirection: 'row', gap: SPACING.md, justifyContent: 'flex-end' },
})
