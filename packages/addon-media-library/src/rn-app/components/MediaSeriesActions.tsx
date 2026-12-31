/**
 * MediaSeriesActions — what a series page offers under its hero: Play (or Resume), "From the
 * beginning", My list and the page's one menu. A phone gives Play the row's width and draws the
 * others in one row under it, the menu at its end; the row wraps when it holds more than the width,
 * and on the narrowest phones "From the beginning" is its glyph alone. "Play on" stays in the
 * phone's bar. A computer has the room, so it draws the movie page's one wrapping row.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaWatchlistButton } from './MediaWatchlistButton.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'

export interface MediaSeriesActionsProps {
  /** A computer's wide page: one wrapping row that also carries "Play on". */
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
  const { width } = useWindowDimensions()
  const narrow = !computer && width < NARROW_WIDTH
  const fromStart =
    onFromStart !== null ? (
      <MediaOutlineButton
        icon="rotate-ccw"
        label={t('media.movie.fromStart')}
        tight={!computer && !narrow}
        iconOnly={narrow}
        testID="media-from-start"
        onPress={onFromStart}
      />
    ) : null
  const watchlist =
    watchlisted !== null ? (
      <MediaWatchlistButton tight={!computer} on={watchlisted} onToggle={onWatchlist} />
    ) : null
  const menu =
    onMenu !== null ? (
      <MediaOutlineButton
        icon="ellipsis"
        label={t('media.watch.seriesMenu')}
        iconOnly
        testID="media-series-menu-button"
        onPress={onMenu}
      />
    ) : null
  const play =
    playLabel !== null ? (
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
    ) : null
  if (computer) {
    return (
      <View style={styles.rowWide}>
        {play}
        {fromStart}
        {onCast !== null ? (
          <MediaOutlineButton
            icon="cast"
            label={t('media.cast.playOn')}
            testID="media-series-cast-button"
            onPress={onCast}
          />
        ) : null}
        {watchlist}
        {menu}
      </View>
    )
  }
  // The labelled ones share what their words leave free; the glyph-only ones keep their size.
  const secondary = [
    { key: 'from-start', button: fromStart, grows: !narrow },
    { key: 'watchlist', button: watchlist, grows: true },
  ].filter(({ button }) => button !== null)
  const cell = ({ key, button, grows }: (typeof secondary)[number]): React.JSX.Element => (
    <View key={key} style={grows ? styles.share : null}>
      {button}
    </View>
  )
  // The menu never wraps onto a line of its own: it goes with the button before it.
  const last = secondary.at(-1)
  return (
    <>
      {play !== null ? <View style={styles.row}>{play}</View> : null}
      {secondary.length > 0 || menu !== null ? (
        <View style={styles.rowWide} testID="media-series-secondary">
          {secondary.slice(0, -1).map(cell)}
          <View style={[styles.row, styles.share]}>
            {last === undefined ? null : cell(last)}
            {menu}
          </View>
        </View>
      ) : null}
    </>
  )
}

/** Below this width the phone's row has no room for every word. */
const NARROW_WIDTH = 360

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
  share: { flexGrow: 1 },
  mainWide: { paddingHorizontal: SPACING['3xl'] },
  ctaText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
})
