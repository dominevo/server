/**
 * MediaWatchSheet — the watched menu of a series, season, movie or episode: the
 * one or two marks the level offers (`watchActions`), the My list entry and, from the Continue
 * watching row, taking the title out of that row, in the kit's sheet. Further entries come as
 * sections of data, each under its own heading.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { WatchAction } from '../media-watched.js'
import type { WatchlistMenuEntry } from '../media-watchlist.js'
import { Icon, MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'

/** The glyph size of a menu row (the viewer's own row draws 18). */
const MENU_ICON = 18

export interface MediaMenuEntry {
  readonly id: string
  readonly icon: string
  readonly label: string
  /** A value at the row's end (a count). */
  readonly trailing?: React.ReactNode
  readonly onPress: () => void
}

export interface MediaMenuSection {
  readonly id: string
  /** Says what the entries under it are about ("Season 2"). */
  readonly title?: string
  readonly entries: readonly MediaMenuEntry[]
}

export interface MediaWatchTarget {
  readonly title: string
  readonly actions: readonly WatchAction[]
  readonly onPick: (action: WatchAction) => void
  /** The My list entry (series and movies only), after the watched marks. */
  readonly watchlist?: { readonly entry: WatchlistMenuEntry; readonly onPick: () => void }
  /** "Remove from Continue watching", on a tile of that row only. */
  readonly removeContinue?: { readonly onPick: () => void }
  /** The heading of the marks, when further sections follow. */
  readonly actionsTitle?: string
  readonly sections?: readonly MediaMenuSection[]
}

export interface MediaWatchSheetProps {
  /** `null` closes the sheet. */
  readonly target: MediaWatchTarget | null
  readonly onClose: () => void
}

export function MediaWatchSheet({ target, onClose }: MediaWatchSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  return (
    <SheetModal
      visible={target !== null}
      onClose={onClose}
      testID="media-watch-sheet"
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <View style={styles.body}>
        <SheetHeader title={target?.title ?? ''} onClose={onClose} />
        {target?.actionsTitle !== undefined ? (
          <Heading text={target.actionsTitle} color={colors.foregroundMuted} />
        ) : null}
        {(target?.actions ?? []).map((action) => (
          <MenuRow
            key={action}
            testID={`media-watch-${action}`}
            leading={
              <Icon
                name={action === 'watched' ? 'check' : 'eye-off'}
                size={MENU_ICON}
                color={colors.foregroundMuted}
              />
            }
            label={t(
              action === 'watched' ? 'media.watch.markWatched' : 'media.watch.markUnwatched',
            )}
            onPress={() => {
              target?.onPick(action)
              onClose()
            }}
          />
        ))}
        {target?.watchlist !== undefined ? (
          <MenuRow
            testID={`media-watchlist-${target.watchlist.entry}`}
            leading={
              <Icon
                name={target.watchlist.entry === 'add' ? 'plus' : 'minus'}
                size={MENU_ICON}
                color={colors.foregroundMuted}
              />
            }
            label={t(
              target.watchlist.entry === 'add'
                ? 'media.watchlist.menuAdd'
                : 'media.watchlist.menuRemove',
            )}
            onPress={() => {
              target.watchlist?.onPick()
              onClose()
            }}
          />
        ) : null}
        {target?.removeContinue !== undefined ? (
          <MenuRow
            testID="media-continue-remove"
            leading={<Icon name="x" size={MENU_ICON} color={colors.foregroundMuted} />}
            label={t('media.home.removeContinue')}
            onPress={() => {
              target.removeContinue?.onPick()
              onClose()
            }}
          />
        ) : null}
        {(target?.sections ?? []).map((section) => (
          <View key={section.id} style={styles.section}>
            {section.title !== undefined ? (
              <Heading text={section.title} color={colors.foregroundMuted} />
            ) : null}
            {section.entries.map((entry) => (
              <MenuRow
                key={entry.id}
                testID={`media-menu-${section.id}-${entry.id}`}
                leading={<Icon name={entry.icon} size={MENU_ICON} color={colors.foregroundMuted} />}
                label={entry.label}
                {...(entry.trailing === undefined ? {} : { trailing: entry.trailing })}
                onPress={() => {
                  entry.onPress()
                  onClose()
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </SheetModal>
  )
}

interface HeadingProps {
  readonly text: string
  readonly color: string
}

function Heading({ text, color }: HeadingProps): React.JSX.Element {
  return (
    <Text style={[styles.heading, { color }]} accessibilityRole="header">
      {text}
    </Text>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.xs },
  section: { gap: SPACING.xs },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingTop: SPACING.md,
  },
})
