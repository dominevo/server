/**
 * MachineSide — the machines of a wide window, always on the left: favourites, then the open ones, then the
 * rest. A press opens the machine (or returns to it); an open one can be closed from its row. Adding a machine
 * and the sign-ins live behind the two buttons under the list.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton, FavouriteStar } from './NetUi.js'
import type { MachineRow } from './net-layout.js'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export const MACHINE_SIDE_WIDTH = 280

export interface MachineSideProps {
  readonly rows: readonly MachineRow[]
  /** `false` until the hub answered: an empty list is then not yet "no machines". */
  readonly answered: boolean
  readonly onOpen: (hostId: string) => void
  readonly onClose: (hostId: string) => void
  readonly onAdd: () => void
}

export function MachineSide({
  rows,
  answered,
  onOpen,
  onClose,
  onAdd,
}: MachineSideProps): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  return (
    <View
      style={[styles.side, { borderColor: colors.border, backgroundColor: colors.surface }]}
      testID="net-machine-side"
    >
      <Text style={[styles.title, { color: colors.foregroundMuted }]}>{t('net.machines.title')}</Text>
      {/* scroll-inset-ok: a side list of a wide window, which has no bottom bar */}
      <ScrollView contentContainerStyle={styles.list}>
        {rows.length === 0 && answered ? (
          <Text style={[styles.empty, { color: colors.foregroundMuted }]}>
            {t('net.machines.none')}
          </Text>
        ) : null}
        {rows.map((row) => (
          <View
            key={row.id}
            style={[
              styles.row,
              row.active ? { backgroundColor: colors.surfaceHover } : null,
            ]}
          >
            <Pressable
              onPress={() => onOpen(row.id)}
              accessibilityRole="button"
              accessibilityLabel={row.label}
              accessibilityState={{ selected: row.active }}
              style={styles.rowMain}
              testID={`net-machine:${row.id}`}
            >
              {row.favourite ? (
                <View style={styles.glyph}>
                  <FavouriteStar size={ICON.md} />
                </View>
              ) : (
                <Icon
                  name="server"
                  size={ICON.md}
                  color={row.active ? colors.primary : colors.foregroundMuted}
                />
              )}
              <View style={styles.rowText}>
                <Text
                  style={[
                    styles.label,
                    { color: row.active ? colors.primary : colors.foreground },
                  ]}
                  numberOfLines={1}
                >
                  {row.label}
                </Text>
                <Text style={[styles.address, { color: colors.foregroundMuted }]} numberOfLines={1}>
                  {row.open ? `${row.address} · ${t('net.machines.open')}` : row.address}
                </Text>
              </View>
            </Pressable>
            {row.open ? (
              <Pressable
                onPress={() => onClose(row.id)}
                accessibilityRole="button"
                accessibilityLabel={t('net.machines.close', { host: row.label })}
                style={styles.close}
              >
                <Icon name="x" size={14} color={colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        ))}
      </ScrollView>
      <View style={[styles.foot, { borderTopColor: colors.border }]}>
        <ActionButton label={t('net.machines.manage')} icon="plus" onPress={onAdd} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  side: { width: MACHINE_SIDE_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  glyph: { width: ICON.md, alignItems: 'center' },
  title: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.md,
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.bold,
    textTransform: 'uppercase',
  },
  list: { paddingHorizontal: SPACING.md, gap: SPACING.xs },
  empty: { padding: SPACING.md, fontSize: TYPOGRAPHY.size.sm },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: RADIUS.md },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: CONTROL.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  rowText: { flex: 1 },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  address: { fontSize: TYPOGRAPHY.size.xs },
  close: { width: CONTROL.md, height: CONTROL.md, alignItems: 'center', justifyContent: 'center' },
  foot: { padding: SPACING.md, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
})
