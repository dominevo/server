/**
 * NcUi — the small pieces the Notifications screens share: button, status pill, filter chip, tab bar, search
 * field, "label, value" fact, a titled block and the warning line a failed read shows. Drawn from the
 * kit's theme tokens, like the viewer's own rows.
 */
import React, { createContext, useContext } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  Icon,
  ScreenToolbar,
  SkeletonBox,
  useKitTheme,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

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

export function Chip({
  label,
  selected,
  onPress,
}: {
  readonly label: string
  readonly selected: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.primary : colors.surface,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          { color: selected ? colors.primaryForeground : colors.foreground },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export interface TabBarProps<T extends string> {
  readonly tabs: readonly { readonly id: T; readonly label: string }[]
  readonly active: T
  readonly onChange: (id: T) => void
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
}: TabBarProps<T>): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.tabBar, { borderBottomColor: colors.border }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabs}
      >
        {tabs.map((tab) => {
          const selected = tab.id === active
          return (
            <Pressable
              key={tab.id}
              onPress={() => onChange(tab.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[styles.tab, { borderBottomColor: selected ? colors.primary : 'transparent' }]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: selected ? colors.foreground : colors.foregroundMuted },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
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
  const t = useNcT()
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
  chip: {
    minHeight: 32,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  chipText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  tabBar: { borderBottomWidth: StyleSheet.hairlineWidth },
  tabs: { paddingHorizontal: SCREEN_GUTTER, gap: SPACING.xl },
  tab: { paddingVertical: SPACING.lg, borderBottomWidth: 2 },
  tabText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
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

/** The app-level reload, set by the root: every section toolbar offers it behind `⋯`. */
export const NcRefreshContext = createContext<(() => void) | null>(null)

export interface SectionRootProps {
  readonly title: string
  readonly subtitle?: string
  /** The section's own actions (a create `+`); the refresh action is added here. */
  readonly actions?: readonly KitHeaderAction[]
  readonly children: React.ReactNode
}

/** A section root: the kit toolbar pinned above the scrolling content (the root is no longer one page scroll). */
export function SectionRoot({
  title,
  subtitle,
  actions = [],
  children,
}: SectionRootProps): React.JSX.Element {
  const t = useNcT()
  const refresh = useContext(NcRefreshContext)
  const all: readonly KitHeaderAction[] =
    refresh === null
      ? actions
      : [
          {
            id: 'refresh',
            icon: 'refresh',
            label: t('app.refresh'),
            onPress: refresh,
            overflow: true,
          },
          ...actions,
        ]
  return (
    <View style={sectionStyles.root}>
      <ScreenToolbar title={title} subtitle={subtitle} actions={all} />
      <ScrollView contentContainerStyle={sectionStyles.content}>{children}</ScrollView>
    </View>
  )
}

const sectionStyles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
