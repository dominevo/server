/**
 * InboxFilterSheet — the History's Filters sheet (planning#1426, #1600): only the unread, those with media, the
 * critical ones; the period (always, today, this week, this month, a custom range), the order, and a reset. There
 * is no camera filter, no rule filter and no sort by priority. A change applies at once (a view filter, never a
 * saved setting); the group and the search live on the screen under the tabs.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { SheetFrame } from './SheetFrame.js'
import { FilterChip, TextField } from './kit24.js'
import {
  applyCustomRange,
  formatIsoDay,
  resetSheet,
  sheetFilterCount,
  type InboxFilters,
  type InboxOrder,
  type InboxPeriod,
} from './inbox-model.js'
import { ActionButton } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const PERIODS: readonly InboxPeriod[] = ['always', 'today', 'week', 'month', 'custom']
const SHOW_ONLY = ['unread', 'withMedia', 'critical'] as const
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
}): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const t = useNcT()
  const [from, setFrom] = useState(formatIsoDay(filters.customFrom))
  const [to, setTo] = useState(formatIsoDay(filters.customTo))
  // The chip opens the two fields; the filter itself only moves once they hold a valid range.
  const [customOpen, setCustomOpen] = useState(filters.period === 'custom')
  const range = applyCustomRange(filters, from, to)
  const fromBad = range.error === 'invalid-from'

  const edit = (text: string, side: 'from' | 'to'): void => {
    const nextFrom = side === 'from' ? text : from
    const nextTo = side === 'to' ? text : to
    if (side === 'from') setFrom(text)
    else setTo(text)
    const next = applyCustomRange(filters, nextFrom, nextTo)
    if (next.error === null) onChange(next.filters)
  }
  const toError =
    range.error === 'order'
      ? t('app.inbox.sheet.dateOrder')
      : range.error === 'invalid-to'
        ? t('app.inbox.sheet.dateInvalid')
        : null

  if (!visible) return null
  return (
    <SheetFrame title={t('app.inbox.sheet.title')} onClose={onClose} testID="nc-inbox-filter-sheet">
      <View style={styles.body}>
        <Text style={[styles.label, { color: colors.foregroundMuted }]}>
          {t('app.inbox.sheet.show')}
        </Text>
        <View style={styles.chips}>
          {SHOW_ONLY.map((key) => (
            <FilterChip
              key={key}
              raised
              label={t(`app.inbox.${key}`)}
              active={filters[key]}
              onPress={() => onChange({ ...filters, [key]: !filters[key] })}
            />
          ))}
        </View>
        <Text style={[styles.label, { color: colors.foregroundMuted }]}>
          {t('app.inbox.sheet.period')}
        </Text>
        <View style={styles.chips}>
          {PERIODS.map((p) => (
            <FilterChip
              key={p}
              raised
              label={t(`app.inbox.sheet.${p}`)}
              active={p === 'custom' ? customOpen : !customOpen && filters.period === p}
              onPress={() => {
                setCustomOpen(p === 'custom')
                if (p === 'custom') {
                  const next = applyCustomRange(filters, from, to)
                  if (next.error === null && next.filters.period === 'custom')
                    onChange(next.filters)
                  return
                }
                onChange({ ...filters, period: p, customFrom: null, customTo: null })
              }}
            />
          ))}
        </View>
        {customOpen ? (
          <View style={styles.dates}>
            <View style={styles.date}>
              <Text style={[styles.caption, { color: colors.foregroundMuted }]}>
                {t('app.inbox.sheet.from')}
              </Text>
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
              <Text style={[styles.caption, { color: colors.foregroundMuted }]}>
                {t('app.inbox.sheet.to')}
              </Text>
              <TextField
                label={t('app.inbox.sheet.to')}
                placeholder={t('app.inbox.sheet.dateHint')}
                value={to}
                onChangeText={(v) => edit(v, 'to')}
                keyboardType="numbers-and-punctuation"
                maxLength={10}
                {...(toError !== null ? { error: toError } : {})}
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
              setCustomOpen(false)
              onChange(resetSheet(filters))
            }}
            disabled={sheetFilterCount(filters) === 0}
          />
          <ActionButton label={t('app.inbox.sheet.done')} tone="primary" onPress={onClose} />
        </View>
      </View>
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  body: { gap: SPACING.lg },
  label: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    marginTop: SPACING.md,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  dates: { flexDirection: 'row', gap: SPACING.lg },
  date: { flex: 1, minWidth: 0, gap: SPACING.sm },
  caption: { fontSize: TYPOGRAPHY.size.sm },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: SPACING.lg,
    marginTop: SPACING.lg,
  },
})
