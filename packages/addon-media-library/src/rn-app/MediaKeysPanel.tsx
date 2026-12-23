/**
 * MediaKeysPanel — the list of keys the player answers to on a computer, opened from the keyboard
 * button of the bottom row. It sits over the picture, top right, and does not stop playback.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { PLAYER_KEYS, type PlayerKeyCap } from './media-player-keys.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44
const PANEL_WIDTH = 372

export interface MediaKeysPanelProps {
  readonly top: number
  readonly right: number
  /** Without a next episode the row of its key is left out. */
  readonly hasNext: boolean
  readonly onClose: () => void
}

export function MediaKeysPanel({
  top,
  right,
  hasNext,
  onClose,
}: MediaKeysPanelProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const line = withAlpha(colors.onPicture, 0.12)
  const cap = (key: PlayerKeyCap, index: number): React.JSX.Element => (
    <View key={index} style={[styles.cap, { backgroundColor: withAlpha(colors.onPicture, 0.14) }]}>
      <Text style={[styles.capText, { color: colors.onPicture }]}>
        {'glyph' in key ? key.glyph : t(key.word)}
      </Text>
    </View>
  )
  return (
    <View
      style={[
        styles.panel,
        { top, right, backgroundColor: withAlpha(colors.mediaBlack, 0.88), borderColor: line },
      ]}
      testID="media-keys-panel"
    >
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.onPicture }]}>
          {t('media.keys.title')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.common.close')}
          onPress={onClose}
          style={styles.close}
          testID="media-keys-close"
        >
          <Icon name="x" size={18} color={colors.onPicture} />
        </Pressable>
      </View>
      {PLAYER_KEYS.filter((row) => hasNext || row.id !== 'next').map((row) => (
        <View key={row.id} style={[styles.row, { borderColor: line }]}>
          <Text style={[styles.label, { color: withAlpha(colors.onPicture, 0.8) }]}>
            {t(row.label)}
          </Text>
          <View style={styles.caps}>{row.caps.map(cap)}</View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    width: PANEL_WIDTH,
    maxWidth: '90%',
    borderRadius: RADIUS.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingBottom: SPACING.sm,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: SPACING.xl,
  },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  close: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 32,
    paddingHorizontal: SPACING.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: SPACING.lg,
  },
  label: { flexShrink: 1, fontSize: TYPOGRAPHY.size.md },
  caps: { flexDirection: 'row', gap: SPACING.sm },
  cap: { borderRadius: RADIUS.sm, paddingHorizontal: SPACING.md, paddingVertical: SPACING.xs },
  capText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
})
