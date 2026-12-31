/**
 * MediaCastRow — the cast of a title under its overview: round photos with the
 * actor and the character underneath, an initials disc when there is no photo.
 * Tapping the row opens the full cast. Drawn only when there is a cast.
 */
import { authedSource, type MediaUrls } from '../media-urls.js'
import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { LONG_SHEET_SHARE, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { castInitials, castRowVisible } from '../media-watchlist.js'
import type { MediaCastMember, MediaItemDetails } from '../media-model.js'
import { SheetHeader, SheetModal, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'
import { MediaSkeleton, MediaSkeletonText, fillCount, skeletonKeys } from './MediaSkeleton.js'

const PHOTO = 64
const PHOTO_LIST = 48
const TITLE_SHADOW = 60

export interface MediaPersonPhotoProps {
  /** Whose photo: the name gives the initials when there is none. */
  readonly member: Pick<MediaCastMember, 'name' | 'photoPath'>
  readonly size: number
  readonly resolve: (path: string | null) => string | null
  readonly headersFor: MediaUrls['headersFor']
}

export function MediaPersonPhoto({
  member,
  size,
  resolve,
  headersFor,
}: MediaPersonPhotoProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const uri = resolve(member.photoPath)
  const box = { width: size, height: size, borderRadius: size / 2 }
  return (
    <View style={[styles.photo, box, { backgroundColor: colors.surface }]}>
      {uri !== null ? (
        <Image
          source={authedSource(uri, headersFor)}
          style={box}
          contentFit="cover"
          cachePolicy="memory-disk"
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={[styles.initials, { color: colors.foregroundMuted }]}>
          {castInitials(member.name)}
        </Text>
      )}
    </View>
  )
}

export interface MediaCastRowProps {
  readonly details: MediaItemDetails | null | undefined
  readonly resolve: (path: string | null) => string | null
  readonly headersFor: MediaUrls['headersFor']
}

export function MediaCastRow({
  details,
  resolve,
  headersFor,
}: MediaCastRowProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [open, setOpen] = useState(false)
  if (details === null || details === undefined || !castRowVisible(details)) return null
  return (
    <View style={styles.block} testID="media-cast-row">
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {t('media.cast.title')}
      </Text>
      {/* scroll-inset-ok: a horizontal strip, not a screen scroller */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {details.cast.map((member) => (
          <Pressable
            key={member.id}
            accessibilityRole="button"
            accessibilityLabel={t('media.cast.all')}
            style={styles.person}
            onPress={() => {
              haptics.tap()
              setOpen(true)
            }}
          >
            <MediaPersonPhoto
              member={member}
              size={PHOTO}
              resolve={resolve}
              headersFor={headersFor}
            />
            <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
              {member.name}
            </Text>
            {member.character !== null && member.character.length > 0 ? (
              <Text style={[styles.character, { color: colors.foregroundMuted }]} numberOfLines={1}>
                {member.character}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
      <MediaCastSheet
        visible={open}
        details={details}
        resolve={resolve}
        headersFor={headersFor}
        onClose={() => setOpen(false)}
      />
    </View>
  )
}

/** The cast on its way: the row's height, its discs running out of the page. */
export function MediaCastRowSkeleton(): React.JSX.Element {
  const { width } = useWindowDimensions()
  return (
    <View style={styles.block} testID="media-cast-row-pending">
      <MediaSkeletonText style={styles.title} width={TITLE_SHADOW} />
      <View style={[styles.row, styles.shadows]}>
        {skeletonKeys(fillCount(width, PHOTO + 2 * SPACING.xl)).map((key) => (
          <View key={key} style={[styles.person, styles.shadow]}>
            <MediaSkeleton style={styles.disc} />
            <MediaSkeletonText style={styles.name} width={PHOTO} />
            <MediaSkeletonText style={styles.character} width={PHOTO_LIST} />
          </View>
        ))}
      </View>
    </View>
  )
}

interface CastSheetProps extends MediaCastRowProps {
  readonly visible: boolean
  readonly details: MediaItemDetails
  readonly onClose: () => void
}

interface CastLineProps extends Omit<MediaPersonPhotoProps, 'size' | 'member'> {
  readonly member: MediaCastMember
}

function CastLine({ member, resolve, headersFor }: CastLineProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.line}>
      <MediaPersonPhoto
        member={member}
        size={PHOTO_LIST}
        resolve={resolve}
        headersFor={headersFor}
      />
      <View style={styles.lineText}>
        <Text style={[styles.lineName, { color: colors.foreground }]} numberOfLines={1}>
          {member.name}
        </Text>
        {member.character !== null && member.character.length > 0 ? (
          <Text style={[styles.character, { color: colors.foregroundMuted }]} numberOfLines={1}>
            {member.character}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

function MediaCastSheet({
  visible,
  details,
  resolve,
  headersFor,
  onClose,
}: CastSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID="media-cast-sheet"
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          maxHeight: Math.round(height * LONG_SHEET_SHARE),
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      <SheetHeader title={t('media.cast.all')} onClose={onClose} />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
        {details.cast.map((member) => (
          <CastLine key={member.id} member={member} resolve={resolve} headersFor={headersFor} />
        ))}
        {details.guestStars.length > 0 ? (
          <Text
            style={[styles.title, styles.guests, { color: colors.foreground }]}
            accessibilityRole="header"
          >
            {t('media.cast.guests')}
          </Text>
        ) : null}
        {details.guestStars.map((member) => (
          <CastLine
            key={`guest-${member.id}`}
            member={member}
            resolve={resolve}
            headersFor={headersFor}
          />
        ))}
      </ScrollView>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  block: { gap: SPACING.lg },
  title: { fontSize: 17, fontWeight: TYPOGRAPHY.weight.medium },
  guests: { paddingTop: SPACING.lg },
  row: { gap: SPACING.xl },
  shadows: { flexDirection: 'row', overflow: 'hidden' },
  shadow: { flexShrink: 0 },
  disc: { width: PHOTO, height: PHOTO, borderRadius: PHOTO / 2 },
  person: { width: PHOTO + SPACING.xl, alignItems: 'center', gap: SPACING.xs },
  photo: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  name: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium, textAlign: 'center' },
  character: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center' },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
  },
  scroll: { flexShrink: 1 },
  list: { gap: SPACING.lg, paddingTop: SPACING.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  lineText: { flex: 1, gap: SPACING.xs },
  lineName: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
