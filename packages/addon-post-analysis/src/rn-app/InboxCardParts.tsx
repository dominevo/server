/**
 * InboxCardParts — what every view of the History draws alike (planning#1600): the face of a notification (its
 * group's, or a bell for one that came through no group), the mark of the multi-select and the row's menu button.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Icon, useKitTheme, type DataListMenuItem } from '@dominevo/viewer-kit'
import { GroupAvatar } from './GroupAvatar.js'
import type { GroupLook } from './groups-model.js'
import type { InboxEntry } from './inbox-schemas.js'
import { ICON, RADIUS } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

/** What a view of one entry is given; the views differ only in how they draw it. */
export interface InboxItemProps {
  readonly entry: InboxEntry
  readonly time: string
  readonly selecting: boolean
  readonly selected: boolean
  /** The group's look; `null` while it is not known, or when the hub does not say it. */
  readonly groupLook: GroupLook | null
  readonly onPress: () => void
  readonly onLongPress: () => void
  readonly onMenu: () => void
  /** What the swipe offers, told to a screen reader too. */
  readonly actions: readonly DataListMenuItem[]
}

/** The face, or the select mark in its place while the list is choosing. */
export function EntryFace({
  entry,
  look,
  size,
  selecting,
  selected,
}: {
  readonly entry: InboxEntry
  readonly look: GroupLook | null
  readonly size: number
  readonly selecting: boolean
  readonly selected: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const circle = { width: size, height: size, borderRadius: size / 2 }
  if (selecting) {
    return (
      <View style={[styles.center, circle]}>
        <View
          style={[
            styles.check,
            {
              borderColor: selected ? colors.primary : colors.foregroundMuted,
              backgroundColor: selected ? colors.primary : 'transparent',
            },
          ]}
        >
          {selected ? <Icon name="check" size={ICON.md} color={colors.primaryForeground} /> : null}
        </View>
      </View>
    )
  }
  if (entry.group !== undefined && look !== null)
    return <GroupAvatar look={look} name={entry.group.name} size={size} />
  return (
    <View style={[styles.center, circle, { backgroundColor: colors.neutralFill }]}>
      <Icon
        name={entry.group === undefined ? 'bell' : 'users'}
        size={size * 0.45}
        color={colors.neutralOn}
      />
    </View>
  )
}

export function EntryMenu({ onPress }: { readonly onPress: () => void }): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={t('app.inbox.actions')}
    >
      <Icon name="ellipsis" size={ICON.lg} color={colors.foregroundMuted} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  check: {
    width: 24,
    height: 24,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
