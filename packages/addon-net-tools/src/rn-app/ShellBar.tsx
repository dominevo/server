/**
 * ShellBar — the shells of one host as a row of chips with a trailing "+", and the limit line under it. The
 * limits are the hub's (from its `session` frame). Until one is known the bar shows no limit and gates nothing:
 * the hub's own refusal speaks. Once known, the bar says so before the press.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { ScrollView } from 'react-native'
import { shellAllowance, type ShellLimits } from './net-limits.js'
import type { HostTab } from './net-session.js'
import { CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export function ShellBar({
  tab,
  limits,
  total,
  beside = null,
  onBeside,
  onSelect,
  onAdd,
  onClose,
}: {
  readonly tab: HostTab
  readonly limits: ShellLimits
  /** Shells open across every host. */
  readonly total: number
  /** The shell drawn beside the active one; `null` = one shell on screen. */
  readonly beside?: string | null
  /** Puts a second shell beside the active one, or takes it away; absent where two do not fit. */
  readonly onBeside?: () => void
  readonly onSelect: (shellId: string) => void
  readonly onAdd: () => void
  readonly onClose: (shellId: string) => void
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const allowance = shellAllowance(limits, { onHost: tab.shells.length, ofUser: total })
  const full = !allowance.ok
  const line = !allowance.ok
    ? t(allowance.scope === 'host' ? 'net.shell.fullHost' : 'net.shell.fullUser', {
        max: allowance.max,
      })
    : limits.known
      ? t('net.shell.limit', { used: tab.shells.length, max: limits.perHost })
      : null
  return (
    <View style={styles.wrap} testID="net-shell-bar">
      {/* scroll-inset-ok: a horizontal strip, not a screen scroller */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {tab.shells.map((shell, index) => {
          const selected = shell.id === tab.activeShell
          const label = t('net.shell.label', { n: index + 1 })
          return (
            <View
              key={shell.id}
              style={[
                styles.chip,
                {
                  backgroundColor: selected ? colors.primary : colors.surface,
                  borderColor: selected || shell.id === beside ? colors.primary : colors.border,
                },
              ]}
            >
              <Pressable
                onPress={() => onSelect(shell.id)}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                style={styles.chipLabel}
              >
                <Text
                  style={[
                    styles.text,
                    { color: selected ? colors.primaryForeground : colors.foreground },
                  ]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </Pressable>
              {selected ? (
                <Pressable
                  onPress={() => onClose(shell.id)}
                  accessibilityRole="button"
                  accessibilityLabel={t('net.shell.close')}
                  style={styles.chipClose}
                >
                  <Icon name="x" size={14} color={colors.primaryForeground} />
                </Pressable>
              ) : null}
            </View>
          )
        })}
        <Pressable
          onPress={onAdd}
          disabled={full}
          accessibilityRole="button"
          accessibilityLabel={t('net.shell.add')}
          accessibilityState={{ disabled: full }}
          style={[
            styles.add,
            {
              borderColor: colors.border,
              backgroundColor: colors.surface,
              opacity: full ? 0.5 : 1,
            },
          ]}
        >
          <Icon name="plus" size={16} color={colors.foreground} />
        </Pressable>
        {onBeside === undefined ? null : (
          <Pressable
            onPress={onBeside}
            accessibilityRole="button"
            accessibilityLabel={t(beside === null ? 'net.shell.beside' : 'net.shell.single')}
            accessibilityState={{ selected: beside !== null }}
            style={[
              styles.besideButton,
              {
                borderColor: beside === null ? colors.border : colors.primary,
                backgroundColor: colors.surface,
              },
            ]}
          >
            <Icon
              name="panel-left"
              size={16}
              color={beside === null ? colors.foreground : colors.primary}
            />
            <Text
              style={[styles.text, { color: beside === null ? colors.foreground : colors.primary }]}
            >
              {t(beside === null ? 'net.shell.beside' : 'net.shell.single')}
            </Text>
          </Pressable>
        )}
      </ScrollView>
      {line === null ? null : (
        <Text style={[styles.limit, { color: full ? colors.warning : colors.foregroundMuted }]}>
          {line}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { paddingTop: SPACING.md, gap: SPACING.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: CONTROL.md,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipLabel: { paddingHorizontal: SPACING.lg, minHeight: CONTROL.md, justifyContent: 'center' },
  chipClose: { paddingRight: SPACING.md, minHeight: CONTROL.md, justifyContent: 'center' },
  text: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  add: {
    width: CONTROL.md,
    height: CONTROL.md,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  besideButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    minHeight: CONTROL.md,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  limit: {
    paddingHorizontal: SCREEN_GUTTER,
    fontSize: TYPOGRAPHY.size.xs,
  },
})
