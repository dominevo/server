/**
 * PickRows — one of a list, as a card of radios with a line under each name; the viewer's own row of a choice has no
 * second line. One that cannot be picked is dimmed with its line, which says why.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { PickOption } from './chat-pick.js'
import { pickId } from './chat-pick.js'
import { Button } from './kit-parts.js'
import { SMALL_TEXT } from './markup/look.js'
import { type AutomaticOrder, pickDetail, pickName } from './pick-words.js'
import { CONTROL, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'
import { useIsPhone } from './use-device-noun.js'

/** The most entries drawn at once; the others when the person asks. */
const PAGE = 20

/** From an account of the person, not of the house. */
function MineBadge({ color }: { readonly color: string }): React.JSX.Element {
  const text = useChatText()
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Text style={[styles.badgeText, { color }]}>{text('chat.pick.mine')}</Text>
    </View>
  )
}

interface PickRowProps {
  readonly option: PickOption
  readonly automatic: AutomaticOrder
  readonly first: boolean
  readonly onPick: () => void
}

function PickRow({ option, automatic, first, onPick }: PickRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const { pick, picked, why, mine } = option
  const title = pickName(text, pick)
  const detail = pickDetail(text, option, useIsPhone(), automatic)
  const disabled = why !== null
  const ink = disabled ? colors.foregroundDisabled : colors.foreground
  const ring = picked
    ? colors.primary
    : disabled
      ? colors.foregroundDisabled
      : colors.foregroundMuted
  return (
    <Pressable
      testID={`chat-pick-${pickId(pick)}`}
      accessibilityRole="radio"
      accessibilityLabel={[title, ...(mine ? [text('chat.pick.mine')] : []), detail]
        .filter((words) => words !== '')
        .join(', ')}
      accessibilityState={{ checked: picked, disabled }}
      aria-checked={picked}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPick}
      style={[styles.row, first ? null : { borderTopWidth: 1, borderColor: colors.border }]}
    >
      <View style={[styles.ring, picked ? styles.full : null, { borderColor: ring }]} />
      <View style={styles.words}>
        <View style={styles.name}>
          <Text style={[SMALL_TEXT, styles.title, { color: ink }]}>{title}</Text>
          {mine ? <MineBadge color={disabled ? ink : colors.foregroundMuted} /> : null}
        </View>
        {detail === '' ? null : (
          <Text
            style={[
              styles.detail,
              { color: disabled ? colors.foregroundDisabled : colors.foregroundMuted },
            ]}
          >
            {detail}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

export interface PickRowsProps {
  readonly options: readonly PickOption[]
  readonly automatic: AutomaticOrder
  readonly label: string
  readonly onPick: (option: PickOption) => void
}

export function PickRows(props: PickRowsProps): React.JSX.Element {
  const { options, automatic, label, onPick } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const [drawn, setDrawn] = useState(PAGE)
  // The one picked is always on the page.
  const shown = options.filter(({ picked }, index) => picked || index < drawn)
  return (
    <>
      <View
        testID="chat-pick-list"
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={[
          styles.card,
          { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
        ]}
      >
        {shown.map((option, index) => (
          <PickRow
            key={pickId(option.pick)}
            option={option}
            automatic={automatic}
            first={index === 0}
            onPick={() => onPick(option)}
          />
        ))}
      </View>
      {shown.length < options.length ? (
        <Button
          testID="chat-pick-more"
          kind="secondary"
          label={text('chat.pick.more')}
          onPress={() => setDrawn(drawn + PAGE)}
        />
      ) : null}
    </>
  )
}

const RING = 20

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    minHeight: CONTROL.lg,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
  ring: {
    width: RING,
    height: RING,
    borderWidth: 2,
    borderRadius: RADIUS.pill,
  },
  full: { borderWidth: 6 },
  words: { flex: 1 },
  name: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  title: { flexShrink: 1, fontWeight: TYPOGRAPHY.weight.medium },
  badge: { borderWidth: 1, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.sm },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
  detail: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
