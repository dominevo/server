/**
 * AdminUi — the few building blocks every section of the Admin app shares: the scrolling page body, the
 * three faces of a hub read (skeleton, error with Retry, the answer), the pushed-screen contract and the
 * placeholder of a section that is not built yet. Everything drawn here is a kit component; colours come
 * from `useKitTheme`.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  Icon,
  MenuRow,
  ScreenToolbar,
  Section,
  SkeletonBox,
  useAppSectionsHidden,
  useHostBack,
  useKitTheme,
  type DataListStatusTone,
  type KitHeaderAction,
  type KitIconComponent,
} from '@dominevo/viewer-kit'
import type { AdminRead } from './admin-read.js'
import {
  SCREEN_GUTTER,
  SKELETON_BLOCK_HEIGHT,
  SPACING,
  TILE_MIN_WIDTH,
  TYPOGRAPHY,
} from './admin-tokens.js'
import { BAR_GLYPH, GLYPH, type GlyphName } from './glyphs.js'
import type { ReadState } from './read-model.js'
import { useAdminT } from './use-admin-t.js'
import { BottomInsetSpacer } from './bottom-inset.js'

/** The scrolling body of a screen, under its toolbar: the page gutter and the gap between blocks. */
export function ScreenBody({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.body}>
      {children}
      <BottomInsetSpacer />
    </ScrollView>
  )
}

/** A screen: toolbar on top, the body filling the rest. */
export function Screen({
  title,
  subtitle,
  onBack,
  actions,
  logo,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly onBack?: () => void
  readonly actions?: readonly KitHeaderAction[]
  /** The logo of what the screen is about (`useToolbarLogo`), between Back and the title. */
  readonly logo?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <View style={styles.fill}>
      <ScreenToolbar
        title={title}
        subtitle={subtitle}
        onBack={onBack}
        actions={actions}
        logo={logo}
      />
      {children}
    </View>
  )
}

/**
 * The contract of a pushed screen (a detail, an editor): the section selector is hidden while it is
 * mounted, and the shell's Back returns to the section instead of leaving the app.
 */
export function usePushedScreen(onBack: () => void): void {
  useAppSectionsHidden(true)
  useHostBack(() => {
    onBack()
    return true
  })
}

/**
 * The toolbar's refresh action: read this screen's data again. It sits behind the bar's `⋯`, under its
 * name, because the host's bar already carries a circular-arrow button of its own (reload the app):
 * two such glyphs side by side cannot be told apart.
 */
export function useRefreshAction(onPress: () => void): KitHeaderAction {
  const t = useAdminT()
  return {
    id: 'refresh',
    icon: BAR_GLYPH.refresh,
    label: t('shell.refresh'),
    onPress,
    overflow: true,
  }
}

/** A catalog glyph as the icon component a kit settings row takes. */
export function glyphIcon(name: GlyphName): KitIconComponent {
  return function Glyph({ size, color }) {
    return <Icon name={name} size={typeof size === 'number' ? size : undefined} color={color} />
  }
}

/** The size the host draws a menu row's glyph at. */
const ACTION_GLYPH_SIZE = 18

/**
 * A row that does something (restart, update, remove, edit): the kit's menu row with a glyph from the
 * whole catalog, coloured the way the row colours its own.
 */
export function ActionRow({
  label,
  glyph,
  onPress,
  destructive = false,
  disabled = false,
}: {
  readonly label: string
  readonly glyph: GlyphName
  readonly onPress: () => void
  readonly destructive?: boolean
  readonly disabled?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = disabled
    ? colors.foregroundDisabled
    : destructive
      ? colors.danger
      : colors.foregroundMuted
  return (
    <MenuRow
      label={label}
      onPress={onPress}
      destructive={destructive}
      disabled={disabled}
      leading={<Icon name={glyph} size={ACTION_GLYPH_SIZE} color={ink} />}
    />
  )
}

export function BlockSkeleton({ count = 1 }: { readonly count?: number }): React.JSX.Element {
  return (
    <View style={styles.stack}>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonBox key={i} style={styles.skeleton} />
      ))}
    </View>
  )
}

function errorTitleKey(state: Extract<ReadState<unknown>, { status: 'error' }>): string {
  if (state.reason === 'unavailable') return 'shell.read.unavailable'
  return state.reason === 'malformed' ? 'shell.read.malformed' : 'shell.read.failed'
}

/** A read that failed, as a whole block: what went wrong, and Retry. */
export function ReadError({
  state,
  onRetry,
}: {
  readonly state: Extract<ReadState<unknown>, { status: 'error' }>
  readonly onRetry: () => void
}): React.JSX.Element {
  const t = useAdminT()
  return (
    <EmptyState
      tone="danger"
      title={t(errorTitleKey(state))}
      body={state.detail === '' ? undefined : state.detail}
      action={{ label: t('shell.retry'), onPress: onRetry }}
    />
  )
}

/** A read that failed, as one row inside a page that has other parts to show: the part's name, and Retry. */
export function ReadErrorRow({
  label,
  onRetry,
}: {
  readonly label: string
  readonly onRetry: () => void
}): React.JSX.Element {
  const t = useAdminT()
  return (
    <Section>
      <ActionRow
        label={t('shell.read.partFailed', { part: label })}
        glyph={GLYPH.retry}
        onPress={onRetry}
      />
    </Section>
  )
}

/**
 * The three faces of one read: a skeleton until it answers, the error with Retry when it fails, the
 * children with the answer. `compact` draws the failure as one row (a part of a page); `label` names it.
 */
export function ReadGate<T>({
  read,
  label,
  compact = false,
  skeletons = 1,
  children,
}: {
  readonly read: AdminRead<T>
  readonly label: string
  readonly compact?: boolean
  readonly skeletons?: number
  readonly children: (data: T) => React.ReactNode
}): React.JSX.Element {
  const t = useAdminT()
  const { state } = read
  if (state.status === 'pending') return <BlockSkeleton count={skeletons} />
  if (state.status === 'error') {
    return compact ? (
      <ReadErrorRow label={label} onRetry={read.reload} />
    ) : (
      <ReadError state={state} onRetry={read.reload} />
    )
  }
  return (
    <View style={styles.stack}>
      {state.staleDetail === null ? null : (
        <Note tone="warning">{t('shell.read.stale', { part: label })}</Note>
      )}
      {children(state.data)}
    </View>
  )
}

/** A quiet line of text: a caveat, a hint. */
export function Note({
  children,
  tone = 'muted',
}: {
  readonly children: string
  readonly tone?: 'muted' | 'warning'
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text
      style={[styles.note, { color: tone === 'warning' ? colors.warning : colors.foregroundMuted }]}
    >
      {children}
    </Text>
  )
}

/** Stat tiles side by side, wrapping on a narrow screen. */
export function TileRow({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <View style={styles.tiles}>{children}</View>
}

/** One tile's slot in a `TileRow`. */
export function TileSlot({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <View style={styles.tile}>{children}</View>
}

/** The kit's status vocabulary as a row tone. */
export function rowTone(status: string): DataListStatusTone {
  switch (status) {
    case 'online':
      return 'success'
    case 'degraded':
      return 'warning'
    case 'failed':
      return 'danger'
    case 'updating':
      return 'info'
    default:
      return 'neutral'
  }
}

/** A section that is not built yet: its toolbar, and a line that says so. */
export function ComingSoon({ title }: { readonly title: string }): React.JSX.Element {
  const t = useAdminT()
  return (
    <Screen title={title}>
      <ScreenBody>
        <EmptyState
          icon={BAR_GLYPH.building}
          title={t('shell.comingSoon.title')}
          body={t('shell.comingSoon.body')}
        />
      </ScreenBody>
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  stack: { gap: SPACING.lg },
  skeleton: { height: SKELETON_BLOCK_HEIGHT },
  note: { fontSize: TYPOGRAPHY.size.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.lg },
  tile: { flexGrow: 1, minWidth: TILE_MIN_WIDTH },
})
