/**
 * ActivityThumb — the picture of one timeline card. A card's thumbnails are its files: up to three side by
 * side (a picture by its bytes, a video by its poster). A card with no file draws the bell, in the danger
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
}: {
  readonly file: ActivityFile
  readonly onPress?: () => void
  readonly label?: string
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
    <View style={[styles.tile, { backgroundColor: colors.surface }]}>{body}</View>
  )
  if (onPress === undefined) return tile
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      {...(label === undefined ? {} : { accessibilityLabel: label })}
      style={styles.strip}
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
      <View
        style={[
          styles.center,
          { width, height, backgroundColor: failed ? colors.dangerFill : colors.surface },
        ]}
      >
        <Icon
          name={glyph}
          size={Math.round(Math.min(width, height) / 3)}
          color={failed ? colors.dangerOn : colors.foregroundMuted}
        />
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
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row' },
  cell: { flex: 1 },
})
