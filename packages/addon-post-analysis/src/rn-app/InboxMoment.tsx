/**
 * InboxMoment — one notification of the timeline view (planning#1600): the time, a dot on the line of its day, and
 * the card. A card with a picture shows it 16:9 with the face and the title under it; one without stays short: the
 * title, the body, then the face and where it came from. Each row draws its own piece of the line, the space under
 * the card included, so the line runs through a day and the list still draws only the rows near the screen.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { EntryFace, EntryMenu, type InboxItemProps } from './InboxCardParts.js'
import { entryName, entryWords, formatBody } from './inbox-detail-model.js'
import { InboxThumb } from './InboxThumb.js'
import { RowSwipe, swipeProps } from './kit-33.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 24
const DOT = 12
/** Where the middle of the dot stands, level with the time. */
const DOT_MIDDLE = 14
/** Holds a time in either clock on one line. */
const TIME_WIDTH = 58

export interface InboxMomentProps extends InboxItemProps {
  /** The camera or the rule it came from; `null` when the entry names neither. */
  readonly source: string | null
  readonly first: boolean
  readonly last: boolean
}

export function InboxMoment(props: InboxMomentProps): React.JSX.Element {
  const { entry, time, selecting, selected, first, last } = props
  const { colors } = useKitTheme()
  const t = useNcT()
  const unread = entry.read === false
  const critical = entry.critical === true
  const words = entryWords(entry)
  const name = entryName(entry, t('app.inbox.noWords'))
  const pictured = entry.thumbnail !== undefined
  const from = entry.group?.name ?? props.source ?? t('app.inbox.detail.unknownSource')
  const title = (
    <View style={styles.line}>
      {critical ? (
        <View accessibilityLabel={t('app.inbox.criticalTag')}>
          <Icon name="triangle-alert" size={ICON.sm} color={colors.danger} />
        </View>
      ) : null}
      <Text
        style={[
          pictured ? styles.caption : styles.title,
          {
            color: words.title === null ? colors.foregroundMuted : colors.foreground,
            fontWeight: unread ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.medium,
          },
        ]}
        numberOfLines={pictured ? 1 : 2}
      >
        {name}
      </Text>
    </View>
  )
  return (
    <View style={styles.moment}>
      <Text style={[styles.time, { color: colors.foregroundMuted }]}>{time}</Text>
      <View style={styles.rail}>
        <View
          style={[
            styles.track,
            { backgroundColor: colors.border },
            first ? styles.trackFirst : null,
            last ? styles.trackLast : null,
          ]}
        />
        <View
          testID={unread ? 'nc-inbox-unread' : 'nc-moment-dot'}
          style={[
            styles.dot,
            { backgroundColor: unread ? colors.primary : colors.foregroundSubtle },
          ]}
        />
      </View>
      <View style={styles.cardColumn}>
        <RowSwipe actions={props.actions} enabled={!selecting}>
          <Pressable
            onPress={props.onPress}
            onLongPress={props.onLongPress}
            accessibilityRole="button"
            accessibilityLabel={unread ? `${t('app.inbox.unreadMark')}. ${name}` : name}
            accessibilityState={{ selected }}
            {...swipeProps(selecting ? [] : props.actions)}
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
            {entry.thumbnail === undefined ? (
              <View style={styles.words}>
                {title}
                {words.title === null || words.body === null ? null : (
                  <Text style={[styles.body, { color: colors.foregroundMuted }]} numberOfLines={3}>
                    {formatBody(words.body)}
                  </Text>
                )}
              </View>
            ) : (
              <View testID="nc-moment-picture">
                <InboxThumb reference={entry.thumbnail} style={styles.picture} />
              </View>
            )}
            <View style={styles.foot}>
              <EntryFace
                entry={entry}
                look={props.groupLook}
                size={FACE}
                selecting={selecting}
                selected={selected}
              />
              <View style={styles.footWords}>
                {pictured ? (
                  title
                ) : (
                  <Text style={[styles.from, { color: colors.foreground }]} numberOfLines={1}>
                    {from}
                  </Text>
                )}
              </View>
              {selecting ? null : <EntryMenu onPress={props.onMenu} />}
            </View>
          </Pressable>
        </RowSwipe>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  moment: { flexDirection: 'row' },
  time: {
    width: TIME_WIDTH,
    paddingTop: DOT_MIDDLE - TYPOGRAPHY.size.xs * 0.7,
    fontSize: TYPOGRAPHY.size.xs,
  },
  rail: { width: DOT, marginRight: SPACING.lg },
  track: { position: 'absolute', top: 0, bottom: 0, left: DOT / 2 - 1, width: 2 },
  trackFirst: { top: DOT_MIDDLE },
  trackLast: { bottom: SPACING.lg },
  dot: { marginTop: DOT_MIDDLE - DOT / 2, width: DOT, height: DOT, borderRadius: RADIUS.pill },
  cardColumn: { flex: 1, minWidth: 0, paddingBottom: SPACING.lg },
  card: { borderRadius: RADIUS.xl, overflow: 'hidden' },
  picture: { width: '100%', aspectRatio: 16 / 9 },
  words: { gap: SPACING.xs, paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  title: { flexShrink: 1, minWidth: 0, fontSize: TYPOGRAPHY.size.lg },
  caption: { flexShrink: 1, minWidth: 0, fontSize: TYPOGRAPHY.size.md },
  body: { fontSize: TYPOGRAPHY.size.md },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  footWords: { flex: 1, minWidth: 0 },
  from: { fontSize: TYPOGRAPHY.size.sm },
})
