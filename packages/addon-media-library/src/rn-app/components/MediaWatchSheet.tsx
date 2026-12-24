/**
 * MediaWatchSheet — the watched menu of a series, season, movie or episode: the
 * one or two marks the level offers (`watchActions`), the My list entry and, from the Continue
 * watching row, taking the title out of that row, in the kit's sheet.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RADIUS, SPACING } from '../media-tokens.js'
import type { WatchAction } from '../media-watched.js'
import type { WatchlistMenuEntry } from '../media-watchlist.js'
import { Icon, MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'

/** The glyph size of a menu row (the viewer's own row draws 18). */
const MENU_ICON = 18

export interface MediaWatchTarget {
  readonly title: string
  readonly actions: readonly WatchAction[]
  readonly onPick: (action: WatchAction) => void
  /** The My list entry (series and movies only), after the watched marks. */
  readonly watchlist?: { readonly entry: WatchlistMenuEntry; readonly onPick: () => void }
  /** "Remove from Continue watching", on a tile of that row only. */
  readonly removeContinue?: { readonly onPick: () => void }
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
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.xs },
})
