/**
 * MediaFollowedHead — the top of a followed title's page: its cover and what is known of it, how many
 * episodes are in the library, missing and still to come, and what can be done with it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, MenuRow, useKitTheme } from '@dominevo/viewer-kit'
import type { FollowPill } from '../media-catalogue.js'
import type { EpisodeCounts } from '../media-followed.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { useMediaT } from '../use-media-t.js'
import { CataloguePill } from './MediaCatalogueParts.js'
import { MediaPoster } from './MediaPoster.js'
import { MediaSkeleton, MediaSkeletonText, skeletonKeys } from './MediaSkeleton.js'

const COVER = { phone: { width: 92, height: 138 }, computer: { width: 132, height: 198 } } as const
const MENU_ICON = 18
const CHEVRON = 16
const TILES = 3

const coverSize = (roomy: boolean): (typeof COVER)[keyof typeof COVER] =>
  roomy ? COVER.computer : COVER.phone

export interface MediaFollowedHeroProps {
  readonly title: string
  readonly facts: string
  readonly pill: FollowPill
  readonly line: string
  readonly poster: { readonly uri: string | null; readonly headersFor: MediaUrls['headersFor'] }
  /** On a computer the cover and the title are larger. */
  readonly roomy: boolean
}

export function MediaFollowedHero({
  title,
  facts,
  pill,
  line,
  poster,
  roomy,
}: MediaFollowedHeroProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const muted = { color: colors.foregroundMuted }
  return (
    <View style={styles.hero}>
      <MediaPoster uri={poster.uri} headersFor={poster.headersFor} {...coverSize(roomy)} />
      <View style={styles.words}>
        <Text
          style={[styles.title, roomy ? styles.titleWide : null, { color: colors.foreground }]}
          accessibilityRole="header"
          numberOfLines={4}
        >
          {title}
        </Text>
        <Text style={[styles.small, muted]}>{facts}</Text>
        <View style={styles.pill}>
          <CataloguePill pill={pill} />
        </View>
        {line === '' ? null : <Text style={[styles.small, muted]}>{line}</Text>}
      </View>
    </View>
  )
}

export function MediaFollowedHeroSkeleton({
  roomy,
}: {
  readonly roomy: boolean
}): React.JSX.Element {
  return (
    <View style={styles.hero} testID="media-followed-loading">
      <MediaSkeleton style={coverSize(roomy)} />
      <View style={styles.words}>
        <MediaSkeletonText style={[styles.title, roomy ? styles.titleWide : null]} width="80%" />
        <MediaSkeletonText style={styles.small} width="55%" />
        <MediaSkeletonText style={styles.small} width="90%" />
      </View>
    </View>
  )
}

interface CountTileProps {
  readonly value: number
  readonly label: string
  readonly warn?: boolean
}

/** A number and its name under it. The kit's `StatTile` has the name on top and no colour for the number. */
function CountTile({ value, label, warn = false }: CountTileProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.tile, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <Text style={[styles.number, TABULAR, { color: warn ? colors.warning : colors.foreground }]}>
        {value}
      </Text>
      <Text style={[styles.small, { color: colors.foregroundMuted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

export function MediaFollowedCounts({ held, missing, coming }: EpisodeCounts): React.JSX.Element {
  const t = useMediaT()
  return (
    <View style={styles.tiles} testID="media-followed-counts">
      <CountTile value={held} label={t('media.catalogue.statLibrary')} />
      <CountTile value={missing} label={t('media.catalogue.statMissing')} warn={missing > 0} />
      <CountTile value={coming} label={t('media.catalogue.statComing')} />
    </View>
  )
}

export function MediaFollowedCountsSkeleton(): React.JSX.Element {
  return (
    <View style={styles.tiles}>
      {skeletonKeys(TILES).map((tile) => (
        <MediaSkeleton key={tile} style={styles.tileShadow} />
      ))}
    </View>
  )
}

export interface MediaFollowedActionsProps {
  /** Absent when the title is not in the library. */
  readonly onOpen?: () => void
  /** The season it is followed from, in words; absent when there is nothing to choose. */
  readonly seasons?: { readonly label: string; readonly onPress: () => void }
  readonly onUnfollow: () => void
  /** Something is being written about the title. */
  readonly busy: boolean
}

export function MediaFollowedActions({
  onOpen,
  seasons,
  onUnfollow,
  busy,
}: MediaFollowedActionsProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const glyph = (name: string, color = colors.foregroundMuted): React.JSX.Element => (
    <Icon name={name} size={MENU_ICON} color={color} />
  )
  const chevron = <Icon name="chevron-right" size={CHEVRON} color={colors.foregroundMuted} />
  return (
    <View style={[styles.actions, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {onOpen === undefined ? null : (
        <MenuRow
          leading={glyph('play')}
          label={t('media.catalogue.openTitle')}
          testID="media-follow-open"
          trailing={chevron}
          onPress={onOpen}
        />
      )}
      {seasons === undefined ? null : (
        <MenuRow
          leading={glyph('library')}
          label={t('media.catalogue.whichSeasons')}
          testID="media-follow-seasons"
          disabled={busy}
          trailing={
            <View style={styles.value}>
              <Text style={[styles.small, { color: colors.foregroundMuted }]} numberOfLines={1}>
                {busy ? t('media.catalogue.following') : seasons.label}
              </Text>
              {chevron}
            </View>
          }
          onPress={seasons.onPress}
        />
      )}
      <MenuRow
        destructive
        disabled={busy}
        leading={glyph('x', colors.danger)}
        label={t('media.catalogue.unfollow')}
        testID="media-follow-stop"
        onPress={onUnfollow}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', gap: SPACING.lg },
  words: { flex: 1, gap: SPACING.sm },
  title: {
    fontSize: TYPOGRAPHY.size.lg,
    lineHeight: 22,
    fontWeight: TYPOGRAPHY.weight.bold,
  },
  titleWide: { fontSize: TYPOGRAPHY.size.xl, lineHeight: 26 },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
  pill: { alignItems: 'flex-start' },
  tiles: { flexDirection: 'row', gap: SPACING.md },
  tile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
  },
  tileShadow: { flex: 1, height: 58, borderRadius: RADIUS.lg },
  number: { fontSize: TYPOGRAPHY.size.xl, lineHeight: 24, fontWeight: TYPOGRAPHY.weight.bold },
  actions: {
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    paddingVertical: SPACING.sm,
    gap: SPACING.md,
  },
  value: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, flexShrink: 1 },
})
