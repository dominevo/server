/**
 * NcUi — the small pieces the Notifications screens share: button, status pill, filter chip, tab bar, search
 * field, "label, value" fact, a titled block and the warning line a failed read shows. Drawn from the
 * kit's theme tokens, like the viewer's own rows.
 */
import type { TabGuardRef } from './nc-tab-guard.js'
import React, { createContext, useContext } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  Icon,
  ScreenToolbar,
  SkeletonBox,
  useKitTheme,
  type KitHeaderAction,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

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
        { backgroundColor: fill, borderColor: colors.border, opacity: disabled ? 0.4 : 1 },
      ]}
    >
      {icon === undefined ? null : <Icon name={icon} size={16} color={ink} />}
      <Text style={[styles.buttonLabel, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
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

/** A titled group of rows: heading, optional action on its right, then the content. */
export function Block({
  title,
  action,
  children,
}: {
  /** Omitted when the page title already says it: no heading row is drawn. */
  readonly title?: string
  readonly action?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.block}>
      {title === undefined && action === undefined ? null : (
        <View style={styles.blockHead}>
          <Text style={[styles.blockTitle, { color: colors.foregroundMuted }]}>{title}</Text>
          {action}
        </View>
      )}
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

/** Set by a drill-in page (Settings): the section toolbar then draws Back. Absent at a section root. */
export const NcBackContext = createContext<(() => void) | null>(null)

/**
 * The tab strip a section pins under its toolbar (the Settings pages). Every page's `SectionRoot` draws it
 * when present, and the strip IS the navigation, so the toolbar shows no Back then.
 */
export const NcTabsContext = createContext<React.ReactNode>(null)

/** Where a page under the tab strip registers its leave guard (`nc-tab-guard`). Absent outside the strip. */
export const NcTabGuardContext = createContext<TabGuardRef | null>(null)

export interface SectionRootProps {
  readonly title: string
  readonly subtitle?: string
  /** The section's own actions (a create `+`); the refresh action is added here. */
  readonly actions?: readonly KitHeaderAction[]
  /**
   * Refresh stands last among the actions instead of behind `⋯`. An action behind `⋯` limits the bar to two others;
   * without one the bar shows as many as fit, and moves the last ones (refresh first) when they do not.
   */
  readonly refreshInBar?: boolean
  /** `false`: the content is a list that scrolls itself (the kit's `DataList`), so no page scroll wraps it. */
  readonly scroll?: boolean
  readonly children: React.ReactNode
}

/** A section root: the kit toolbar pinned above the scrolling content (the root is no longer one page scroll). */
export function SectionRoot({
  title,
  subtitle,
  actions = [],
  refreshInBar = false,
  scroll = true,
  children,
}: SectionRootProps): React.JSX.Element {
  const t = useNcT()
  const refresh = useContext(NcRefreshContext)
  const onBack = useContext(NcBackContext)
  const tabs = useContext(NcTabsContext)
  const refreshAction = (onPress: () => void): KitHeaderAction => ({
    id: 'refresh',
    icon: 'refresh',
    label: t('app.refresh'),
    onPress,
  })
  const all: readonly KitHeaderAction[] =
    refresh === null
      ? actions
      : refreshInBar
        ? [...actions, refreshAction(refresh)]
        : [{ ...refreshAction(refresh), overflow: true }, ...actions]
  return (
    <View style={sectionStyles.root}>
      <ScreenToolbar
        title={title}
        subtitle={subtitle}
        actions={all}
        onBack={tabs === null ? (onBack ?? undefined) : undefined}
      />
      {tabs}
      {scroll ? (
        <KitScreenScroll contentContainerStyle={sectionStyles.content}>{children}</KitScreenScroll>
      ) : (
        <View style={sectionStyles.list}>{children}</View>
      )}
    </View>
  )
}

const sectionStyles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  list: { flex: 1 },
})
