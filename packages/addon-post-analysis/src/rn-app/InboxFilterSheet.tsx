/**
 * InboxFilterSheet — the History's Filters sheet (planning#1426): the period (always, today, this week, this month,
 * a custom range), the order, and a reset. There is no camera filter, no rule filter and no sort by priority. A
 * change applies at once (a view filter, never a saved setting); the group, the unread / media / critical chips
 * and the search live on the screen under the tabs.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { FilterChip, TextField } from './kit24.js'
import {
  formatIsoDay,
  parseIsoDay,
  resetSheet,
  sheetFilterCount,
  type InboxFilters,
  type InboxOrder,
  type InboxPeriod,
} from './inbox-model.js'
import { ActionButton } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const PERIODS: readonly InboxPeriod[] = ['always', 'today', 'week', 'month', 'custom']
const ORDERS: readonly InboxOrder[] = ['newest', 'oldest']

export function InboxFilterSheet({
  visible,
  filters,
  onChange,
  onClose,
}: {
  readonly visible: boolean
  readonly filters: InboxFilters
  readonly onChange: (next: InboxFilters) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  const [from, setFrom] = useState(formatIsoDay(filters.customFrom))
  const [to, setTo] = useState(formatIsoDay(filters.customTo))
  const fromDay = parseIsoDay(from)
  const toDay = parseIsoDay(to)
  const fromBad = from.trim() !== '' && fromDay === null
  const toBad = to.trim() !== '' && toDay === null

  const edit = (text: string, side: 'from' | 'to'): void => {
    if (side === 'from') setFrom(text)
    else setTo(text)
    const nextFrom = side === 'from' ? parseIsoDay(text) : fromDay
    const nextTo = side === 'to' ? parseIsoDay(text) : toDay
    onChange({ ...filters, period: 'custom', customFrom: nextFrom, customTo: nextTo })
  }

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID="nc-inbox-filter-sheet"
      dialogLabel={t('app.inbox.sheet.title')}
      sheetStyle={[styles.sheet, { backgroundColor: colors.backgroundElevated }]}
    >
      <SheetHeader
        title={t('app.inbox.sheet.title')}
        onClose={onClose}
        closeLabel={t('app.close')}
      />
      <View style={styles.body}>
        <Text style={[styles.label, { color: colors.foregroundMuted }]}>
          {t('app.inbox.sheet.period')}
        </Text>
        <View style={styles.chips}>
          {PERIODS.map((p) => (
            <FilterChip
              key={p}
              raised
              label={t(`app.inbox.sheet.${p}`)}
              active={filters.period === p}
              onPress={() =>
                onChange({
                  ...filters,
                  period: p,
                  customFrom: p === 'custom' ? fromDay : null,
                  customTo: p === 'custom' ? toDay : null,
                })
              }
            />
          ))}
        </View>
        {filters.period === 'custom' ? (
          <View style={styles.dates}>
            <View style={styles.date}>
              <TextField
                label={t('app.inbox.sheet.from')}
                placeholder={t('app.inbox.sheet.dateHint')}
                value={from}
                onChangeText={(v) => edit(v, 'from')}
                keyboardType="numbers-and-punctuation"
                maxLength={10}
                {...(fromBad ? { error: t('app.inbox.sheet.dateInvalid') } : {})}
              />
            </View>
            <View style={styles.date}>
              <TextField
                label={t('app.inbox.sheet.to')}
                placeholder={t('app.inbox.sheet.dateHint')}
                value={to}
                onChangeText={(v) => edit(v, 'to')}
                keyboardType="numbers-and-punctuation"
                maxLength={10}
                {...(toBad ? { error: t('app.inbox.sheet.dateInvalid') } : {})}
              />
            </View>
          </View>
        ) : null}
        <Text style={[styles.label, { color: colors.foregroundMuted }]}>
          {t('app.inbox.sheet.order')}
        </Text>
        <View style={styles.chips}>
          {ORDERS.map((o) => (
            <FilterChip
              key={o}
              raised
              label={t(`app.inbox.sheet.${o}`)}
              active={filters.order === o}
              onPress={() => onChange({ ...filters, order: o })}
            />
          ))}
        </View>
        <View style={styles.footer}>
          <ActionButton
            label={t('app.inbox.sheet.reset')}
            onPress={() => {
              setFrom('')
              setTo('')
              onChange(resetSheet(filters))
            }}
            disabled={sheetFilterCount(filters) === 0}
          />
          <ActionButton label={t('app.inbox.sheet.done')} tone="primary" onPress={onClose} />
        </View>
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingBottom: SPACING.xl,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.lg },
  label: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    marginTop: SPACING.md,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  dates: { flexDirection: 'row', gap: SPACING.lg },
  date: { flex: 1 },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: SPACING.lg,
    marginTop: SPACING.lg,
  },
})
