/**
 * CcuUi — the small pieces the CCU screens share: button, status pill, search
 * field, "label, value" fact, a titled block and the warning line a failed read shows. Drawn from the
 * kit's theme tokens, like the viewer's own rows.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Icon, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

export interface ActionButtonProps {
  readonly label: string
  readonly onPress: () => void
  readonly icon?: string
  readonly disabled?: boolean
  readonly tone?: 'primary' | 'neutral' | 'danger'
}

export function ActionButton({
  label,
  onPress,
  icon,
  disabled = false,
  tone = 'neutral',
}: ActionButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const fill =
    tone === 'primary' ? colors.primary : tone === 'danger' ? colors.dangerFill : colors.surface
  const ink =
    tone === 'primary'
      ? colors.primaryForeground
      : tone === 'danger'
        ? colors.dangerOn
        : colors.foreground
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[
        styles.button,
        { backgroundColor: fill, borderColor: colors.border, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      {icon === undefined ? null : <Icon name={icon} size={16} color={ink} />}
      <Text style={[styles.buttonLabel, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

export function Pill({
  label,
  tone,
}: {
  readonly label: string
  readonly tone: Tone
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const fill = {
    success: colors.successFill,
    warning: colors.warningFill,
    danger: colors.dangerFill,
    info: colors.infoFill,
    neutral: colors.neutralFill,
  }[tone]
  const ink = {
    success: colors.successOn,
    warning: colors.warningOn,
    danger: colors.dangerOn,
    info: colors.infoOn,
    neutral: colors.neutralOn,
  }[tone]
  return (
    <View style={[styles.pill, { backgroundColor: fill }]}>
      <Text style={[styles.pillText, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
}: {
  readonly value: string
  readonly onChangeText: (text: string) => void
  readonly placeholder: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Icon name="search" size={16} color={colors.foregroundSubtle} />
      <TextInput
        style={[styles.searchInput, { color: colors.foreground }]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.foregroundSubtle}
        accessibilityLabel={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
    </View>
  )
}

export function Fact({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.fact}>
      <Text style={[styles.factLabel, { color: colors.foregroundSubtle }]}>{label}</Text>
      <Text style={[styles.factValue, { color: colors.foreground }]} numberOfLines={3}>
        {value}
      </Text>
    </View>
  )
}

/** A titled group of rows: heading, optional action on its right, then the content. */
export function Block({
  title,
  action,
  children,
}: {
  readonly title: string
  readonly action?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.block}>
      <View style={styles.blockHead}>
        <Text style={[styles.blockTitle, { color: colors.foregroundMuted }]}>{title}</Text>
        {action}
      </View>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {children}
      </View>
    </View>
  )
}

/** One row of a card: pressable when it opens something, with a hairline above all but the first. */
export function CardRow({
  children,
  onPress,
  first = false,
  accessibilityLabel,
}: {
  readonly children: React.ReactNode
  readonly onPress?: () => void
  readonly first?: boolean
  readonly accessibilityLabel?: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const style = [
    styles.cardRow,
    first
      ? null
      : { borderTopColor: colors.borderSubtle, borderTopWidth: StyleSheet.hairlineWidth },
  ]
  if (onPress === undefined) return <View style={style}>{children}</View>
  return (
    <Pressable
      onPress={onPress}
      style={style}
      accessibilityRole="button"
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
    >
      {children}
    </Pressable>
  )
}

export function Muted({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return <Text style={[styles.muted, { color: colors.foregroundSubtle }]}>{text}</Text>
}

export function Primary({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text style={[styles.primary, { color: colors.foreground }]} numberOfLines={2}>
      {text}
    </Text>
  )
}

/** The warning a failed read shows, with a retry; a failed read is never an empty list. */
export function ReadWarning({
  title,
  message,
  onRetry,
}: {
  readonly title: string
  readonly message: string
  readonly onRetry?: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useCcuT()
  return (
    <View
      style={[styles.warning, { borderColor: colors.warning, backgroundColor: colors.warningFill }]}
    >
      <Text style={[styles.warningTitle, { color: colors.warningOn }]}>{title}</Text>
      {message === '' ? null : (
        <Text style={[styles.warningText, { color: colors.warningOn }]}>{message}</Text>
      )}
      {onRetry === undefined ? null : (
        <ActionButton label={t('app.retry')} icon="refresh" onPress={onRetry} />
      )}
    </View>
  )
}

export function BlockSkeleton(): React.JSX.Element {
  return <SkeletonBox style={styles.skeleton} />
}

const styles = StyleSheet.create({
  button: {
    minHeight: 40,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  buttonLabel: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  pill: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.pill,
    alignSelf: 'flex-start',
  },
  pillText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  search: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: TYPOGRAPHY.size.md, paddingVertical: SPACING.md },
  fact: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: SPACING.xl,
    paddingVertical: SPACING.sm,
  },
  factLabel: { fontSize: TYPOGRAPHY.size.sm },
  factValue: {
    flexShrink: 1,
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
    textAlign: 'right',
  },
  block: { gap: SPACING.md },
  blockHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  blockTitle: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium, flexShrink: 1 },
  card: { borderRadius: RADIUS.xl, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardRow: { padding: SPACING.lg, gap: SPACING.sm },
  muted: { fontSize: TYPOGRAPHY.size.sm },
  primary: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  warning: {
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
  },
  warningTitle: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  warningText: { fontSize: TYPOGRAPHY.size.sm },
  skeleton: { height: 64 },
})
