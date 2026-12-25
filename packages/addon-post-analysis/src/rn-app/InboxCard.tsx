/**
 * InboxCard — one notification of the expanded view (planning#1426, #1600): the face, the group (and the camera or
 * rule it came from), the time, the title, the body, and its files over the card's full width. Unread reads in the
 * title's weight and the folded corner; critical wears the danger border and its tag. Marking and deleting are on
 * the card's menu, the multi-select bar and, where the viewer has it, the swipe.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { AttachmentStage } from './AttachmentStage.js'
import { EntryFace, EntryMenu, type InboxItemProps } from './InboxCardParts.js'
import { entryName, entryWords, formatBody } from './inbox-detail-model.js'
import { swipeProps } from './kit-33.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 40
const CORNER = 18

export interface InboxCardProps extends InboxItemProps {
  /** The camera or the rule it came from; `null` when the entry names neither. */
  readonly source: string | null
  readonly picked: string | undefined
  readonly onPick: (id: string) => void
  readonly playing: boolean
  readonly onPlay: (playing: boolean) => void
}

export function InboxCard(props: InboxCardProps): React.JSX.Element {
  const { entry, source, time, selecting, selected, groupLook } = props
  const { onPress, onLongPress, onMenu } = props
  const { colors } = useKitTheme()
  const t = useNcT()
  const unread = entry.read === false
  const critical = entry.critical === true
  const words = entryWords(entry)
  const name = entryName(entry, t('app.inbox.noWords'))
  const place = [entry.group?.name, source].filter((part) => part != null).join(' · ')
  return (
    <View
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
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={unread ? `${t('app.inbox.unreadMark')}. ${name}` : name}
        accessibilityState={{ selected }}
        {...swipeProps(selecting ? [] : props.actions)}
        testID={`nc-inbox-open-${entry.id}`}
        style={styles.head}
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
            <Text style={[styles.place, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {place === '' ? t('app.inbox.detail.unknownSource') : place}
            </Text>
            <Text style={[styles.time, { color: colors.foregroundSubtle }]}>{time}</Text>
            {selecting ? null : <EntryMenu onPress={onMenu} />}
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
            <Text style={[styles.body, { color: colors.foregroundMuted }]} numberOfLines={3}>
              {formatBody(words.body)}
            </Text>
          )}
          {words.title === null && words.body === null ? (
            <Text style={[styles.body, { color: colors.foregroundSubtle }]}>
              {t('app.inbox.noWords')}
            </Text>
          ) : null}
          {critical ? (
            <View style={[styles.pill, { backgroundColor: colors.dangerFill }]}>
              <Text style={[styles.pillText, { color: colors.dangerOn }]}>
                {t('app.inbox.criticalTag')}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
      <AttachmentStage
        entry={entry}
        title={name}
        picked={props.picked}
        onPick={props.onPick}
        playing={props.playing}
        onPlay={props.onPlay}
        selecting={selecting}
        onPress={onPress}
        onLongPress={onLongPress}
      />
      {unread ? (
        <View
          pointerEvents="none"
          testID="nc-inbox-unread"
          style={[
            styles.corner,
            { borderTopColor: colors.primary, borderLeftColor: 'transparent' },
          ]}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: RADIUS.xl, overflow: 'hidden' },
  head: { flexDirection: 'row', gap: SPACING.lg, padding: SPACING.lg },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, paddingRight: SPACING.md },
  place: { flex: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  time: { fontSize: TYPOGRAPHY.size.xs },
  title: { fontSize: TYPOGRAPHY.size.lg },
  body: { fontSize: TYPOGRAPHY.size.md },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.pill,
    marginTop: SPACING.sm,
  },
  pillText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  corner: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 0,
    height: 0,
    borderTopWidth: CORNER,
    borderLeftWidth: CORNER,
  },
})
