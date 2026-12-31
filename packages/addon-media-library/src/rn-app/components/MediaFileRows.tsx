/**
 * The rows of a title's files and the bar of a choice: a row opens its options, a long press (or the
 * options) starts choosing several, and while choosing a row is ticked by a tap.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { MediaTitleFile } from '@dominevo/types'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useFootInset, useBottomInset } from '../media-bottom-inset.js'
import { formatBytes, formatOf } from '../media-files.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'

const BOX = 20
const MARK = 14

export interface MediaFileRowProps {
  readonly file: MediaTitleFile
  readonly label: string
  readonly copy: boolean
  readonly selecting: boolean
  readonly chosen: boolean
  readonly last: boolean
  readonly onToggle: () => void
  /** Starts choosing, with this file chosen. */
  readonly onChoose: () => void
  readonly onOptions: () => void
}

export function MediaFileRow({
  file,
  label,
  copy,
  selecting,
  chosen,
  last,
  onToggle,
  onChoose,
  onOptions,
}: MediaFileRowProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const busy = file.state === 'free' ? null : t(`media.files.state.${file.state}`)
  return (
    <View
      style={[
        styles.row,
        last ? null : { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
      ]}
    >
      <Pressable
        testID={`media-file-${file.id}`}
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        {...(selecting ? { accessibilityState: { checked: chosen } } : {})}
        accessibilityLabel={label}
        style={styles.main}
        onPress={selecting ? onToggle : onOptions}
        onLongPress={selecting ? onToggle : onChoose}
        onContextMenu={(e) => {
          e.preventDefault()
          if (selecting) onToggle()
          else onOptions()
        }}
      >
        {selecting ? (
          <View
            style={[
              styles.box,
              { borderColor: chosen ? colors.primary : colors.foregroundMuted },
              chosen ? { backgroundColor: colors.primary } : null,
            ]}
          >
            {chosen ? <Icon name="check" size={MARK} color={colors.primaryForeground} /> : null}
          </View>
        ) : null}
        <View style={styles.words}>
          <Text style={[styles.label, { color: colors.foreground }]} numberOfLines={2}>
            {label}
          </Text>
          <View style={styles.facts}>
            <Text style={[styles.line, { color: colors.foregroundSubtle }]}>
              {formatOf(file) ?? t('media.files.formatUnknown')}
            </Text>
            {copy ? (
              <Text
                style={[styles.tag, { color: colors.foregroundMuted, borderColor: colors.border }]}
              >
                {t('media.files.copy')}
              </Text>
            ) : null}
            {busy === null ? null : (
              <Text style={[styles.tag, { color: colors.warning, borderColor: colors.warning }]}>
                {busy}
              </Text>
            )}
          </View>
        </View>
        <Text style={[styles.size, { color: colors.foregroundMuted }]}>
          {formatBytes(file.bytes, locale)}
        </Text>
      </Pressable>
      {selecting ? null : (
        <Pressable
          testID={`media-file-options-${file.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${t('media.files.options')}: ${label}`}
          hitSlop={8}
          style={styles.options}
          onPress={onOptions}
        >
          <Icon name="ellipsis" size={18} color={colors.foregroundMuted} />
        </Pressable>
      )}
    </View>
  )
}

export interface MediaSelectionBarProps {
  readonly count: number
  readonly bytes: number
  readonly onCancel: () => void
  readonly onBin: () => void
}

/** "2 chosen · 2,5 GB", Cancel and Bin, over the foot of the page. */
export function MediaSelectionBar({
  count,
  bytes,
  onCancel,
  onBin,
}: MediaSelectionBarProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  // above what covers the foot, and above the "Playing on" bar while there is one
  const covered = useBottomInset(SPACING.lg)
  const foot = useFootInset(SPACING.lg)
  return (
    <View
      testID="media-files-selection"
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          paddingBottom: covered > foot ? covered : foot,
        },
      ]}
    >
      <Text style={[styles.count, { color: colors.foregroundMuted }]}>
        {t('media.files.selected', { count, size: formatBytes(bytes, locale) })}
      </Text>
      <MediaOutlineButton label={t('media.files.cancel')} compact onPress={onCancel} />
      <MediaPrimaryButton
        icon="trash-2"
        label={t('media.files.bin')}
        tone="danger"
        disabled={count === 0}
        testID="media-files-bin"
        onPress={onBin}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
  },
  box: {
    width: BOX,
    height: BOX,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flex: 1, gap: SPACING.xs },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.md },
  line: { fontSize: TYPOGRAPHY.size.sm },
  tag: {
    fontSize: TYPOGRAPHY.size.xs,
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
  },
  size: { fontSize: TYPOGRAPHY.size.md },
  options: { paddingVertical: SPACING.lg, paddingRight: SPACING.xl, paddingLeft: SPACING.sm },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    borderTopWidth: 1,
  },
  count: { flex: 1, fontSize: TYPOGRAPHY.size.md },
})
