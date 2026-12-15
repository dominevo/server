/**
 * ActivityThumb — the picture of one timeline card. A card's thumbnails are its files: up to three side by
 * side (a picture by its bytes, a video by its poster). A card with no file draws the bell on the card surface, in the danger
 * colour when the dispatch failed; an export draws the film. A file that has no still, or whose still fails
 * to load, draws its kind's glyph, never a broken-image mark.
 */
import React, { useState } from 'react'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import { Icon, useAuthHeaders, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import { fileThumbPath, isBell, type ActivityFile, type ActivityItem } from './activity-model.js'
import { RADIUS } from './nc-tokens.js'

/** How many of a card's files its picture shows. */
export const THUMB_FILES = 3

/** The bell / film glyph is one fixed size on every card, whatever width the card is drawn at. */
const GLYPH_SIZE = 28

function glyphOf(file: ActivityFile): string {
  if (file.mediaType === 'audio') return 'volume-2'
  if (file.mediaType === 'video') return 'video'
  return 'image'
}

/** One file as a tile: its still, else its glyph. `onPress` opens it. */
export function FileTile({
  file,
  onPress,
  label,
  large = false,
}: {
  readonly file: ActivityFile
  readonly onPress?: () => void
  readonly label?: string
  /** The big preview of a gallery or a list row: the card's width at 16:9, not the thumb strip's fixed tile. */
  readonly large?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const [broken, setBroken] = useState(false)
  const path = fileThumbPath(file)
  const uri = path === null ? undefined : hubUrl(path)
  const headers = uri === undefined ? undefined : authHeaders(uri)
  const body =
    uri === undefined || broken ? (
      <Icon name={glyphOf(file)} size={20} color={colors.foregroundMuted} />
    ) : (
      <Image
        source={{ uri, ...(headers === undefined ? {} : { headers }) }}
        style={styles.fill}
        resizeMode="cover"
        onError={() => setBroken(true)}
      />
    )
  const tile = (
    <View style={[large ? styles.largeTile : styles.tile, { backgroundColor: colors.surface }]}>{body}</View>
  )
  if (onPress === undefined) return tile
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      {...(label === undefined ? {} : { accessibilityLabel: label })}
      style={large ? styles.large : styles.strip}
    >
      {tile}
    </Pressable>
  )
}

export function ActivityThumb({
  item,
  width,
  height,
}: {
  readonly item: ActivityItem
  readonly width: number
  readonly height: number
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const failed = item.status === 'dead'
  if (isBell(item) || item.type === 'export') {
    const glyph = item.type === 'export' ? 'film' : 'bell'
    return (
      <View style={[styles.center, { width, height, backgroundColor: colors.surface }]}>
        <Icon name={glyph} size={GLYPH_SIZE} color={failed ? colors.danger : colors.foregroundMuted} />
      </View>
    )
  }
  const shown = item.files.slice(0, THUMB_FILES)
  return (
    <View style={[styles.row, { width, height }]}>
      {shown.map((file) => (
        <View key={file.id} style={styles.cell}>
          <FileTile file={file} />
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignSelf: 'stretch' },
  tile: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  strip: { width: 96, height: 72, borderRadius: RADIUS.md, overflow: 'hidden' },
  large: { width: '100%', aspectRatio: 16 / 9, borderRadius: RADIUS.md, overflow: 'hidden' },
  largeTile: { width: '100%', aspectRatio: 16 / 9, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row' },
  cell: { flex: 1 },
})
