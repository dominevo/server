/**
 * InboxCard — one notification of the History list (planning#1426): the source line, the time, the title, the body
 * (three lines expanded, one compact), its first picture under the text and the group it came through, with its
 * face. Unread reads in the title's weight and a primary dot; critical wears the danger border. Marking and
 * deleting are on the row's menu and the multi-select bar (the kit has no swipe row).
 */
import React, { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useAuthHeaders, useCapClient, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import type { GroupLook } from './groups-model.js'
import type { InboxEntry } from './inbox-schemas.js'
import { artifactThumbPath, NcGetArtifactAnswerSchema } from './nc-artifact-thumb.js'
import { callNcAction, useNcRead } from './nc-api.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { artifactIdOf } from './inbox-gallery.js'
import { GroupAvatar } from './GroupAvatar.js'
import { entryName, entryWords } from './inbox-detail-model.js'

export const CARD_THUMB = 64
const PILL_FACE = 16

export interface InboxCardProps {
  readonly entry: InboxEntry
  readonly expanded: boolean
  readonly source: string
  readonly time: string
  readonly selecting: boolean
  readonly selected: boolean
  /** The group's look; `null` while it is not known, or when the hub does not say it. */
  readonly groupLook: GroupLook | null
  readonly onPress: () => void
  readonly onLongPress: () => void
  readonly onMenu: () => void
}

export function InboxCard(props: InboxCardProps): React.JSX.Element {
  const {
    entry,
    expanded,
    source,
    time,
    selecting,
    selected,
    groupLook,
    onPress,
    onLongPress,
    onMenu,
  } = props
  const { colors } = useKitTheme()
  const t = useNcT()
  const unread = entry.read === false
  const critical = entry.critical === true
  const words = entryWords(entry)
  const mediaCount = entry.media?.length ?? 0
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={entryName(entry, t('app.inbox.noWords'))}
      accessibilityState={{ selected }}
      testID={`nc-inbox-card-${entry.id}`}
      style={[
        styles.card,
        {
          backgroundColor: selected ? colors.surfaceHover : colors.surface,
          borderColor: selected ? colors.primary : critical ? colors.danger : colors.border,
          borderWidth: selected || critical ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}
    >
      <View style={styles.head}>
        {selecting ? (
          <View
            style={[
              styles.check,
              {
                borderColor: selected ? colors.primary : colors.foregroundMuted,
                backgroundColor: selected ? colors.primary : 'transparent',
              },
            ]}
          >
            {selected ? <Icon name="check" size={12} color={colors.primaryForeground} /> : null}
          </View>
        ) : unread ? (
          <View
            accessibilityLabel={t('app.inbox.unreadMark')}
            style={[styles.dot, { backgroundColor: colors.primary }]}
          />
        ) : null}
        <Text style={[styles.source, { color: colors.foregroundMuted }]} numberOfLines={1}>
          {source}
        </Text>
        <Text style={[styles.time, { color: colors.foregroundSubtle }]}>{time}</Text>
        {selecting ? null : (
          <Pressable
            onPress={onMenu}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('app.inbox.actions')}
            style={styles.menu}
          >
            <Icon name="ellipsis" size={18} color={colors.foregroundMuted} />
          </Pressable>
        )}
      </View>
      {words.title === null ? null : (
        <Text
          style={[
            styles.title,
            {
              color: colors.foreground,
              fontWeight: unread ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.medium,
            },
          ]}
          numberOfLines={2}
        >
          {words.title}
        </Text>
      )}
      {words.body === null ? null : (
        <Text
          style={[styles.body, { color: colors.foregroundMuted }]}
          numberOfLines={expanded ? 3 : 1}
        >
          {words.body}
        </Text>
      )}
      {words.title === null && words.body === null ? (
        <Text style={[styles.body, { color: colors.foregroundSubtle }]}>
          {t('app.inbox.noWords')}
        </Text>
      ) : null}
      {expanded && entry.thumbnail !== undefined ? (
        <View style={styles.media}>
          <InboxThumb reference={entry.thumbnail} />
          {mediaCount > 1 ? (
            <Text style={[styles.more, { color: colors.foregroundMuted }]}>
              {t('app.inbox.moreMedia', { count: mediaCount - 1 })}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.tags}>
        {critical ? (
          <View style={[styles.pill, { backgroundColor: colors.dangerFill }]}>
            <Text style={[styles.pillText, { color: colors.dangerOn }]}>
              {t('app.inbox.criticalTag')}
            </Text>
          </View>
        ) : null}
        {entry.group === undefined ? null : (
          <View style={[styles.pill, { backgroundColor: colors.neutralFill }]}>
            {groupLook === null ? (
              <Icon name="users" size={11} color={colors.neutralOn} />
            ) : (
              <GroupAvatar look={groupLook} name={entry.group.name} size={PILL_FACE} />
            )}
            <Text style={[styles.pillText, { color: colors.neutralOn }]} numberOfLines={1}>
              {entry.group.name}
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  )
}

/** The first picture of an entry: the artifact's own bytes (or its video's poster); nothing drawn when it is gone. */
function InboxThumb({ reference }: { readonly reference: string }): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const [broken, setBroken] = useState(false)
  const id = artifactIdOf(reference)
  const artifact = useNcRead(id === null ? null : reference, () =>
    callNcAction(client, 'nc.getArtifact', { artifactId: id }, NcGetArtifactAnswerSchema),
  )
  const path = artifactThumbPath(artifact.data?.artifact ?? null)
  if (path === null || broken) {
    return (
      <View style={[styles.thumb, styles.thumbEmpty, { backgroundColor: colors.neutralFill }]}>
        <Icon name="image" size={20} color={colors.foregroundSubtle} />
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
  card: {
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  dot: { width: 8, height: 8, borderRadius: RADIUS.pill },
  check: {
    width: 18,
    height: 18,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  source: { flex: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  time: { fontSize: TYPOGRAPHY.size.xs },
  menu: { marginRight: -SPACING.sm },
  title: { fontSize: TYPOGRAPHY.size.md },
  body: { fontSize: TYPOGRAPHY.size.sm },
  media: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, marginTop: SPACING.sm },
  thumb: { width: CARD_THUMB, height: CARD_THUMB, borderRadius: RADIUS.lg },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  more: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md, marginTop: SPACING.xs },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.pill,
    maxWidth: '100%',
  },
  pillText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
})
