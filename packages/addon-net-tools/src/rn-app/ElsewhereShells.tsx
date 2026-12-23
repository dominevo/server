/**
 * ElsewhereShells — the terminals this person has open on another device, as one line under the shell strip
 * that opens the list. "Bring it here" attaches this device to the shell; the hub then takes it from the
 * other one, because a terminal is on one device at a time.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, Section, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton, CardRow, Muted, Primary } from './NetUi.js'
import { type ElsewhereLine, type ElsewhereShell, elsewhereLine } from './net-elsewhere.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface ElsewhereShellsProps {
  readonly shells: readonly ElsewhereShell[]
  readonly onBring: (shell: ElsewhereShell) => void
}

export function ElsewhereShells({
  shells,
  onBring,
}: ElsewhereShellsProps): React.JSX.Element | null {
  const t = useNetT()
  const lineText = (line: ElsewhereLine): string =>
    line.device === null ? t(line.key) : t(line.key, { device: line.device })
  const { colors } = useKitTheme()
  const [open, setOpen] = useState(false)
  if (shells.length === 0) return null
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        style={styles.line}
        testID="net-elsewhere"
      >
        <Icon name="monitor" size={14} color={colors.foregroundMuted} />
        <Text style={[styles.text, { color: colors.foregroundMuted }]} numberOfLines={1}>
          {t('net.elsewhere.count', { count: shells.length })}
        </Text>
        <Icon name="chevron-right" size={14} color={colors.foregroundMuted} />
      </Pressable>
      <SheetModal
        visible={open}
        onClose={() => setOpen(false)}
        sheetStyle={{ backgroundColor: colors.background }}
        testID="net-elsewhere-sheet"
      >
        <SheetHeader title={t('net.elsewhere.title')} onClose={() => setOpen(false)} />
        <View style={styles.body}>
          <Muted text={t('net.elsewhere.bringHint')} />
          {/* No title on the card: the line that opened the sheet already said how many there are. */}
          <Section>
            {shells.map((shell, index) => (
              <CardRow key={shell.sessionId} first={index === 0}>
                <View style={styles.row}>
                  <View style={styles.rowText}>
                    <Primary text={shell.hostLabel} />
                    <Muted text={lineText(elsewhereLine(shell))} />
                  </View>
                  <ActionButton
                    label={t('net.elsewhere.bring')}
                    tone="primary"
                    onPress={() => {
                      setOpen(false)
                      onBring(shell)
                    }}
                  />
                </View>
              </CardRow>
            ))}
          </Section>
        </View>
      </SheetModal>
    </>
  )
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SCREEN_GUTTER,
    paddingVertical: SPACING.sm,
  },
  text: { flexShrink: 1, fontSize: TYPOGRAPHY.size.sm },
  body: { padding: SCREEN_GUTTER, gap: SPACING.lg },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  rowText: { flex: 1, gap: SPACING.xs },
})
