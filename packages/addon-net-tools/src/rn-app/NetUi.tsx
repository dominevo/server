/**
 * NetUi — the small pieces the Net tools screens share: button, labelled field, "label, value" fact, a
 * titled block, the warning a failed read shows, the section root and the full pushed screen. Drawn from
 * the kit's theme tokens, like the viewer's own rows.
 */
import React, { createContext, useContext } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  Icon,
  ScreenToolbar,
  Section,
  SkeletonBox,
  useAppSectionsHidden,
  useHostBack,
  useKitTheme,
  type KitHeaderAction,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useKeyboardRoom } from './use-keyboard-room.js'
import { useNetT } from './use-net-t.js'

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

/** A labelled single-line text field. */
export function Field({
  label,
  value,
  onChangeText,
  hint,
  error,
  secure = false,
  multiline = false,
  numeric = false,
  placeholder,
}: {
  readonly label: string
  readonly value: string
  readonly onChangeText: (text: string) => void
  readonly hint?: string
  readonly error?: string
  readonly secure?: boolean
  readonly multiline?: boolean
  readonly numeric?: boolean
  readonly placeholder?: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: colors.foregroundMuted }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={secure}
        multiline={multiline}
        {...(numeric ? { keyboardType: 'number-pad' as const } : {})}
        {...(placeholder === undefined
          ? {}
          : { placeholder, placeholderTextColor: colors.foregroundSubtle })}
        style={[
          styles.input,
          multiline ? styles.inputMulti : null,
          {
            color: colors.foreground,
            backgroundColor: colors.surface,
            borderColor: error === undefined ? colors.border : colors.danger,
          },
        ]}
      />
      {error === undefined && hint === undefined ? null : (
        <Text
          style={[
            styles.hint,
            { color: error === undefined ? colors.foregroundSubtle : colors.danger },
          ]}
        >
          {error ?? hint}
        </Text>
      )}
    </View>
  )
}

/** A titled card of rows (the kit's `Section`); an action closes the card as a row of its own. */
export function Block({
  title,
  action,
  children,
}: {
  readonly title: string
  readonly action?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <Section title={title}>
      {children}
      {action === undefined ? null : <CardRow>{action}</CardRow>}
    </Section>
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

/** A filled star, in the text presentation every platform has: the kit's icons are outlines only. */
const FILLED_STAR = '\u2605\uFE0E'

/** The mark of a favourite machine: a FILLED star. An outline star is never drawn for "set". */
export function FavouriteStar({ size }: { readonly size: number }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text style={[styles.star, { color: colors.primary, fontSize: size, lineHeight: size + 2 }]}>
      {FILLED_STAR}
    </Text>
  )
}

export function Muted({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return <Text style={[styles.muted, { color: colors.foregroundSubtle }]}>{text}</Text>
}

export function Primary({
  text,
  mono = false,
}: {
  readonly text: string
  readonly mono?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text
      style={[styles.primary, { color: colors.foreground }, mono ? styles.mono : null]}
      numberOfLines={3}
    >
      {text}
    </Text>
  )
}

/** "label, value" — one fact of a detail screen. */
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
      <Text style={[styles.factLabel, { color: colors.foregroundMuted }]}>{label}</Text>
      <Text style={[styles.factValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  )
}

/** A key's type and full fingerprint, selectable-looking and monospaced: the thing the person compares. */
export function Fingerprint({
  keyType,
  sha256,
}: {
  readonly keyType: string
  readonly sha256: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.cardRow}>
      <Text style={[styles.muted, { color: colors.foregroundSubtle }]}>{keyType}</Text>
      <Text selectable style={[styles.primary, styles.mono, { color: colors.foreground }]}>
        {sha256}
      </Text>
    </View>
  )
}

/** The warning a failed read shows, with a retry; a failed read is never an empty list. */
export function ReadWarning({
  title,
  message,
  onRetry,
  tone = 'warning',
}: {
  readonly title: string
  readonly message: string
  readonly onRetry?: () => void
  readonly tone?: 'warning' | 'danger'
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNetT()
  const border = tone === 'danger' ? colors.danger : colors.warning
  const fill = tone === 'danger' ? colors.dangerFill : colors.warningFill
  const ink = tone === 'danger' ? colors.dangerOn : colors.warningOn
  return (
    <View style={[styles.warning, { borderColor: border, backgroundColor: fill }]}>
      <Text style={[styles.warningTitle, { color: ink }]}>{title}</Text>
      {message === '' ? null : <Text style={[styles.warningText, { color: ink }]}>{message}</Text>}
      {onRetry === undefined ? null : (
        <ActionButton label={t('net.retry')} icon="refresh-cw" onPress={onRetry} />
      )}
    </View>
  )
}

export function BlockSkeleton(): React.JSX.Element {
  return <SkeletonBox style={styles.skeleton} />
}

/** The app-level reload, set by the root: every section toolbar offers it behind `⋯`. */
export const NetRefreshContext = createContext<(() => void) | null>(null)

export interface SectionRootProps {
  readonly title: string
  readonly subtitle?: string
  /** The section's own actions (a create `+`); the refresh action is added here. */
  readonly actions?: readonly KitHeaderAction[]
  /** `false`: the content is a list that scrolls itself (the kit's `DataList`), so no page scroll wraps it. */
  readonly scroll?: boolean
  /** A page reached from another one (the sign-ins, from the machines' gear): the toolbar's Back. */
  readonly onBack?: () => void
  readonly children: React.ReactNode
}

/** A section root: the kit toolbar pinned above the content. */
export function SectionRoot({
  title,
  subtitle,
  actions = [],
  scroll = true,
  onBack,
  children,
}: SectionRootProps): React.JSX.Element {
  const t = useNetT()
  const refresh = useContext(NetRefreshContext)
  const all: readonly KitHeaderAction[] =
    refresh === null
      ? actions
      : [
          {
            id: 'refresh',
            icon: 'refresh-cw',
            label: t('net.refresh'),
            onPress: refresh,
            overflow: true,
          },
          ...actions,
        ]
  return (
    <View style={styles.root}>
      <ScreenToolbar
        title={title}
        {...(subtitle === undefined ? {} : { subtitle })}
        {...(onBack === undefined ? {} : { onBack })}
        actions={all}
      />
      {scroll ? (
        <KitScreenScroll contentContainerStyle={styles.content}>
          <View style={styles.stack}>{children}</View>
        </KitScreenScroll>
      ) : (
        <View style={styles.root}>{children}</View>
      )}
    </View>
  )
}

/**
 * The full screen an editor or detail is: the kit toolbar with Back, a scrolling body and a pinned footer
 * for the Save bar. While mounted it hides the section selector and answers the host Back, so Back pops
 * this screen before it leaves the app. `fill` is for content that scrolls itself (a text, a document): it gets
 * the room that is left, above the soft keyboard.
 */
export function PushedFrame({
  title,
  subtitle,
  onClose,
  actions = [],
  maxBarActions,
  belowBar,
  fill = false,
  footer,
  testID,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  readonly actions?: readonly KitHeaderAction[]
  /** How many actions stand in the toolbar; without it they are all behind `⋯`. */
  readonly maxBarActions?: number
  /** What stays between the toolbar and the page: the section switch of a wide window. */
  readonly belowBar?: React.ReactNode
  readonly fill?: boolean
  readonly footer?: React.ReactNode
  readonly testID: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  useAppSectionsHidden(true)
  useHostBack(() => {
    onClose()
    return true
  })
  return (
    <View style={styles.root} testID={testID}>
      <View style={belowBar === undefined ? undefined : styles.wideHead}>
        <ScreenToolbar
          title={title}
          {...(subtitle === undefined ? {} : { subtitle })}
          onBack={onClose}
          {...(maxBarActions === undefined
            ? { actions: actions.map((a) => ({ ...a, overflow: true })) }
            : { actions, maxBarActions })}
        />
      </View>
      {belowBar}
      {fill ? (
        <FillBody>{children}</FillBody>
      ) : (
        <KitScreenScroll contentContainerStyle={styles.content}>
          <View style={styles.stack}>{children}</View>
        </KitScreenScroll>
      )}
      {footer === undefined ? null : (
        <View
          style={[
            styles.footer,
            { borderTopColor: colors.border, backgroundColor: colors.background },
          ]}
        >
          {footer}
        </View>
      )}
    </View>
  )
}

function FillBody({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const room = useKeyboardRoom()
  return (
    <View
      ref={room.ref}
      onLayout={room.onLayout}
      style={[styles.root, { paddingBottom: room.inset }]}
    >
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // The toolbar's round buttons are taller than the title and must not reach the switch below.
  wideHead: { paddingBottom: SPACING.sm },
  content: { padding: SCREEN_GUTTER },
  stack: { gap: SPACING['2xl'] },
  footer: {
    padding: SCREEN_GUTTER,
    borderTopWidth: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
  },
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
  field: { gap: SPACING.sm },
  fieldLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  input: {
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: TYPOGRAPHY.size.md,
  },
  inputMulti: { minHeight: 120, textAlignVertical: 'top' },
  hint: { fontSize: TYPOGRAPHY.size.sm },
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
  cardRow: { padding: SPACING.lg, gap: SPACING.sm },
  muted: { fontSize: TYPOGRAPHY.size.sm },
  star: { textAlign: 'center' },
  primary: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  mono: { fontFamily: 'monospace' },
  warning: {
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
  },
  warningTitle: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  warningText: { fontSize: TYPOGRAPHY.size.sm },
  skeleton: { position: 'relative', height: 64 },
})

/** The height of a chip. A line of text that stands where a row of chips would takes the same height. */
export const CHIP_HEIGHT = 32

/** A filter / mode chip. */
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
        chipStyles.chip,
        {
          backgroundColor: selected ? colors.primary : colors.surface,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
    >
      <Text
        style={[
          chipStyles.text,
          { color: selected ? colors.primaryForeground : colors.foreground },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  )
}

const chipStyles = StyleSheet.create({
  chip: {
    minHeight: CHIP_HEIGHT,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  text: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
})
