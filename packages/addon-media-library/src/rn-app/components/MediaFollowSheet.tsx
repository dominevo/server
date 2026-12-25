/**
 * MediaFollowSheet — a followed title: what is known of it, its page in the library when it is there,
 * for a series the season it is followed from, and the way to stop following it.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { Followed } from '@dominevo/types'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

const MENU_ICON = 18

export interface MediaFollowSheetProps {
  /** `null` closes the sheet. */
  readonly entry: Followed | null
  readonly line: string
  readonly onClose: () => void
  readonly onOpenTitle: (entry: Followed) => void
  readonly onFromSeason: (entry: Followed, season: number) => void
  readonly onUnfollow: (entry: Followed) => void
}

export function MediaFollowSheet(props: MediaFollowSheetProps): React.JSX.Element {
  const { entry, onClose } = props
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  return (
    <SheetModal
      visible={entry !== null}
      onClose={onClose}
      testID="media-follow-sheet"
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      {entry === null ? null : <FollowMenu key={entry.id} {...props} entry={entry} />}
    </SheetModal>
  )
}

/** The seasons a series can be followed from: the ones known, and always the one it is followed from. */
function seasonsOf(entry: Followed): readonly number[] {
  if (entry.kind === 'movie') return []
  const last = Math.max(entry.seasonCount ?? 0, entry.fromSeason)
  return last < 2 ? [] : Array.from({ length: last }, (_, index) => index + 1)
}

function FollowMenu({
  entry,
  line,
  onClose,
  onOpenTitle,
  onFromSeason,
  onUnfollow,
}: MediaFollowSheetProps & { readonly entry: Followed }): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [choosing, setChoosing] = useState(false)
  const seasons = seasonsOf(entry)
  const from = entry.kind === 'series' ? entry.fromSeason : 1
  const seasonLabel = (season: number): string =>
    season === 1 ? t('media.catalogue.allSeasons') : t('media.catalogue.seasonFrom', { season })
  const glyph = (name: string, color = colors.foregroundMuted): React.JSX.Element => (
    <Icon name={name} size={MENU_ICON} color={color} />
  )
  const note = [styles.note, { color: colors.foregroundMuted }]
  if (choosing)
    return (
      <View style={styles.body}>
        <SheetHeader title={t('media.catalogue.whichSeasons')} onClose={onClose} />
        {/* scroll-inset-ok: a bounded list inside a sheet */}
        <ScrollView style={styles.seasons}>
          {seasons.map((season) => (
            <MenuRow
              key={season}
              label={seasonLabel(season)}
              selected={season === from}
              testID={`media-follow-season-${season}`}
              trailing={season === from ? glyph('check', colors.primary) : null}
              onPress={() => {
                // save-discard: one choice of a menu, applied by the tap that makes it
                if (season !== from) onFromSeason(entry, season)
                onClose()
              }}
            />
          ))}
        </ScrollView>
      </View>
    )
  return (
    <View style={styles.body}>
      <SheetHeader title={entry.title} onClose={onClose} />
      <Text style={note}>{line}</Text>
      {entry.libraryItemId === null ? null : (
        <MenuRow
          leading={glyph('play')}
          label={t('media.catalogue.openTitle')}
          testID="media-follow-open"
          onPress={() => {
            onClose()
            onOpenTitle(entry)
          }}
        />
      )}
      {seasons.length === 0 ? null : (
        <MenuRow
          leading={glyph('library')}
          label={t('media.catalogue.whichSeasons')}
          testID="media-follow-seasons"
          trailing={<Text style={note}>{seasonLabel(from)}</Text>}
          onPress={() => setChoosing(true)}
        />
      )}
      <MenuRow
        destructive
        leading={glyph('x', colors.danger)}
        label={t('media.catalogue.unfollow')}
        testID="media-follow-stop"
        onPress={() => {
          onClose()
          onUnfollow(entry)
        }}
      />
      <Text style={note}>{t('media.catalogue.followHint')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.xs },
  seasons: { maxHeight: 320 },
  note: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
})
