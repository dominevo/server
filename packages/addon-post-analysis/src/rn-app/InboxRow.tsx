/**
 * InboxRow — one notification of the compact view (planning#1600): a row of its day's block. The face, the unread
 * dot, the title and the body on one line each, a small picture, the time. The first and the last row of a day
 * round the block; the list still holds one item per notification, so it draws only the rows near the screen.
 */
import React, { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useAuthHeaders, useCapClient, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import { EntryFace, EntryMenu, type InboxItemProps } from './InboxCardParts.js'
import { entryName, entryWords, formatBody } from './inbox-detail-model.js'
import { artifactIdOf } from './inbox-gallery.js'
import { artifactThumbPath, NcGetArtifactAnswerSchema } from './nc-artifact-thumb.js'
import { callNcAction, useNcRead } from './nc-api.js'
import { swipeProps } from './kit-33.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 50
const THUMB = { width: 64, height: 46 } as const

export interface InboxRowProps extends InboxItemProps {
  readonly first: boolean
  readonly last: boolean
}

export function InboxRow(props: InboxRowProps): React.JSX.Element {
  const { entry, time, selecting, selected, groupLook, first, last } = props
  const { colors } = useKitTheme()
  const t = useNcT()
  const unread = entry.read === false
  const words = entryWords(entry)
  const name = entryName(entry, t('app.inbox.noWords'))
  return (
    <Pressable
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      accessibilityRole="button"
      accessibilityLabel={unread ? `${t('app.inbox.unreadMark')}. ${name}` : name}
      accessibilityState={{ selected }}
      {...swipeProps(selecting ? [] : props.actions)}
      testID={`nc-inbox-card-${entry.id}`}
      style={[
        styles.row,
        {
          backgroundColor: selected ? colors.surfaceHover : colors.surface,
          borderColor: colors.border,
        },
        first ? styles.first : null,
        last ? styles.last : null,
      ]}
    >
      <EntryFace
        entry={entry}
        look={groupLook}
        size={FACE}
        selecting={selecting}
        selected={selected}
      />
      <View style={styles.words}>
        <View style={styles.line}>
          {unread ? (
            <View
              testID="nc-inbox-unread"
              style={[styles.dot, { backgroundColor: colors.primary }]}
            />
          ) : null}
          {entry.critical === true ? (
            <View accessibilityLabel={t('app.inbox.criticalTag')}>
              <Icon name="triangle-alert" size={ICON.sm} color={colors.danger} />
            </View>
          ) : null}
          <Text
            style={[
              styles.title,
              {
                color: words.title === null ? colors.foregroundMuted : colors.foreground,
                fontWeight: unread ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.regular,
              },
            ]}
            numberOfLines={1}
          >
            {name}
          </Text>
        </View>
        {words.title === null || words.body === null ? null : (
          <Text style={[styles.body, { color: colors.foregroundMuted }]} numberOfLines={1}>
            {formatBody(words.body)}
          </Text>
        )}
      </View>
      {entry.thumbnail === undefined ? null : <InboxThumb reference={entry.thumbnail} />}
      <View style={styles.end}>
        <Text style={[styles.time, { color: colors.foregroundSubtle }]}>{time}</Text>
        {selecting ? null : <EntryMenu onPress={props.onMenu} />}
      </View>
    </Pressable>
  )
}

/** The first picture of an entry: the artifact's own bytes (or its video's poster); a mark when it is gone. */
function InboxThumb({ reference }: { readonly reference: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const t = useNcT()
  const [broken, setBroken] = useState(false)
  const id = artifactIdOf(reference)
  const artifact = useNcRead(id === null ? null : reference, () =>
    callNcAction(client, 'nc.getArtifact', { artifactId: id }, NcGetArtifactAnswerSchema),
  )
  const path = artifactThumbPath(artifact.data?.artifact ?? null)
  if (path === null || broken) {
    const gone = broken || artifact.data?.artifact === null
    return (
      <View
        style={[styles.thumb, styles.thumbEmpty, { backgroundColor: colors.surfaceHover }]}
        {...(gone ? { accessibilityLabel: t('app.activity.gallery.reason.gone') } : {})}
      >
        {gone ? <Icon name="file-x" size={ICON.md} color={colors.foregroundSubtle} /> : null}
      </View>
    )
  }
  const uri = hubUrl(path)
  const headers = authHeaders(uri)
  return (
    <Image
      source={{ uri, ...(headers === undefined ? {} : { headers }) }}
      style={[styles.thumb, { backgroundColor: colors.neutralFill }]}
      resizeMode="cover"
      onError={() => setBroken(true)}
      accessibilityIgnoresInvertColors
    />
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  first: { borderTopLeftRadius: RADIUS.xl, borderTopRightRadius: RADIUS.xl },
  last: {
    borderBottomLeftRadius: RADIUS.xl,
    borderBottomRightRadius: RADIUS.xl,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  dot: { width: 8, height: 8, borderRadius: RADIUS.pill },
  title: { flexShrink: 1, minWidth: 0, fontSize: TYPOGRAPHY.size.md },
  body: { fontSize: TYPOGRAPHY.size.sm },
  thumb: { ...THUMB, borderRadius: RADIUS.lg },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  end: { alignItems: 'flex-end', gap: SPACING.sm },
  time: { fontSize: TYPOGRAPHY.size.xs },
})
