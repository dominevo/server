/**
 * MediaSeriesActions — what a series page offers under its hero: Play (or Resume), "From the
 * beginning" and My list. A phone gives Play the row's width and keeps "Play on" and the menu in
 * the bar; a computer has the room, so it draws the movie page's one wrapping row with all five.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaWatchlistButton } from './MediaWatchlistButton.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'

export interface MediaSeriesActionsProps {
  /** A computer's wide page: one wrapping row that also carries "Play on" and the menu. */
  readonly computer: boolean
  /** The Play button's words; `null` while no episode is known to play. */
  readonly playLabel: string | null
  readonly onPlay: () => void
  /** `null` when the episode has no saved position to start over from. */
  readonly onFromStart: (() => void) | null
  /** `null` when nothing here can be sent to a TV. */
  readonly onCast: (() => void) | null
  /** `null` while the series is not loaded. */
  readonly onMenu: (() => void) | null
  /** `null` while the series is not loaded: no My list button yet. */
  readonly watchlisted: boolean | null
  readonly onWatchlist: (next: boolean) => void
}

export function MediaSeriesActions({
  computer,
  playLabel,
  onPlay,
  onFromStart,
  onCast,
  onMenu,
  watchlisted,
  onWatchlist,
}: MediaSeriesActionsProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const fromStart =
    onFromStart !== null ? (
      <MediaOutlineButton
        icon="rotate-ccw"
        label={t('media.movie.fromStart')}
        grow={!computer}
        testID="media-from-start"
        onPress={onFromStart}
      />
    ) : null
  const watchlist = (grow: boolean): React.JSX.Element | null =>
    watchlisted !== null ? (
      <MediaWatchlistButton grow={grow} on={watchlisted} onToggle={onWatchlist} />
    ) : null
  // On a phone "From the beginning" takes a second row, which My list then shares.
  const second = !computer && fromStart !== null
  return (
    <>
      <View style={computer ? styles.rowWide : styles.row}>
        {playLabel !== null ? (
          <Pressable
            accessibilityRole="button"
            style={[
              styles.cta,
              computer ? styles.mainWide : styles.main,
              { backgroundColor: colors.primary },
            ]}
            onPress={onPlay}
          >
            <Icon name="play" size={18} color={colors.primaryForeground} />
            <Text style={[styles.ctaText, { color: colors.primaryForeground }]}>{playLabel}</Text>
          </Pressable>
        ) : null}
        {computer ? fromStart : null}
        {computer && onCast !== null ? (
          <MediaOutlineButton
            icon="cast"
            label={t('media.cast.playOn')}
            testID="media-series-cast-button"
            onPress={onCast}
          />
        ) : null}
        {second ? null : watchlist(false)}
        {computer && onMenu !== null ? (
          <MediaOutlineButton
            icon="ellipsis"
            label={t('media.watch.seriesMenu')}
            iconOnly
            testID="media-series-menu-button"
            onPress={onMenu}
          />
        ) : null}
      </View>
      {second ? (
        <View style={styles.row}>
          {fromStart}
          {watchlist(true)}
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  cta: {
    height: 48,
    borderRadius: RADIUS.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  row: { flexDirection: 'row', gap: SPACING.md },
  rowWide: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  main: { flex: 1 },
  mainWide: { paddingHorizontal: SPACING['3xl'] },
  ctaText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
})
