/**
 * GroupsTab — the person's notification groups (planning#1426, #1259): "My groups" (they own) and "House groups"
 * (they receive), each with its face, who they are in it and its unread count. A row opens the group's page; `+`
 * opens a new group. Loading, failed, empty and ready are four different pictures (D315).
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, useKitTheme, type KitHeaderAction } from '@dominevo/viewer-kit'
import { ErrorState } from './kit24.js'
import { GroupAvatar } from './GroupAvatar.js'
import { GroupSheet } from './GroupSheet.js'
import { useGroups } from './groups-api.js'
import type { GroupRow } from './groups-model.js'
import { Block, BlockSkeleton, CardRow, SectionRoot } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

type Open = { readonly kind: 'group'; readonly id: string } | { readonly kind: 'new' }

export function GroupsTab({
  userId,
  isAdmin,
  onOpenHistory,
}: {
  readonly userId: string
  /** An administrator also sees and changes the house groups they are not in. */
  readonly isAdmin: boolean
  /** The group's history is the History tab filtered by that group. */
  readonly onOpenHistory: (groupId: string) => void
}): React.JSX.Element {
  const t = useNcT()
  const groups = useGroups(userId, isAdmin)
  const [open, setOpen] = useState<Open | null>(null)
  const actions: readonly KitHeaderAction[] = [
    {
      id: 'new-group',
      icon: 'plus',
      label: t('app.groups.new'),
      onPress: () => setOpen({ kind: 'new' }),
    },
  ]
  const data = groups.data
  const empty = data !== undefined && data.lists.mine.length === 0 && data.lists.house.length === 0
  return (
    <>
      <SectionRoot title={t('app.groups.title')} actions={actions}>
        {data === undefined ? (
          groups.error === null ? (
            <View testID="nc-groups-loading">
              <BlockSkeleton />
            </View>
          ) : (
            <ErrorState
              title={t('app.groups.loadFailed')}
              body={groups.error}
              onRetry={groups.reload}
              testID="nc-groups-failed"
            />
          )
        ) : empty ? (
          <EmptyState
            icon="users"
            title={t('app.groups.emptyTitle')}
            body={t('app.groups.emptyBody')}
            testID="nc-groups-empty"
          />
        ) : (
          <View style={styles.lists} testID="nc-groups-list">
            <GroupBlock
              title={t('app.groups.mine')}
              rows={data.lists.mine}
              onOpen={(id) => setOpen({ kind: 'group', id })}
            />
            <GroupBlock
              title={t('app.groups.house')}
              rows={data.lists.house}
              onOpen={(id) => setOpen({ kind: 'group', id })}
            />
          </View>
        )}
      </SectionRoot>
      {open === null || data === undefined ? null : (
        <GroupSheet
          target={open.kind === 'new' ? null : open.id}
          data={data}
          userId={userId}
          // A page closes itself alone: an answer that comes after it was left must not close what is open now.
          onClose={() => setOpen((now) => (now === open ? null : now))}
          onChanged={groups.reload}
          onOpenHistory={(id) => {
            setOpen(null)
            onOpenHistory(id)
          }}
        />
      )}
    </>
  )
}

function GroupBlock({
  title,
  rows,
  onOpen,
}: {
  readonly title: string
  readonly rows: readonly GroupRow[]
  readonly onOpen: (id: string) => void
}): React.JSX.Element | null {
  if (rows.length === 0) return null
  return (
    <Block title={title}>
      {rows.map((row, i) => (
        <GroupLine key={row.id} row={row} first={i === 0} onPress={() => onOpen(row.id)} />
      ))}
    </Block>
  )
}

function GroupLine({
  row,
  first,
  onPress,
}: {
  readonly row: GroupRow
  readonly first: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useNcLanguage()
  const status =
    row.mute?.muted === true
      ? row.mute.mutedUntil === null
        ? t('app.groups.mutedForever')
        : t('app.groups.mutedUntil', {
            when: new Date(row.mute.mutedUntil).toLocaleString(language),
          })
      : row.manage
        ? t('app.groups.youManage')
        : t('app.groups.memberOnly')
  return (
    <CardRow first={first} onPress={onPress} accessibilityLabel={row.name}>
      <View style={styles.line}>
        <GroupAvatar look={row.look} name={row.name} />
        <View style={styles.text}>
          <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
            {row.name}
          </Text>
          <Text style={[styles.status, { color: colors.foregroundSubtle }]} numberOfLines={1}>
            {status}
          </Text>
        </View>
        {row.unread === null || row.unread === 0 ? null : (
          <View style={[styles.badge, { backgroundColor: colors.primary }]}>
            <Text style={[styles.badgeText, { color: colors.primaryForeground }]}>
              {row.unread}
            </Text>
          </View>
        )}
      </View>
    </CardRow>
  )
}

const styles = StyleSheet.create({
  lists: { gap: SPACING['2xl'] },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl, flex: 1 },
  text: { flex: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  status: { fontSize: TYPOGRAPHY.size.sm },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
})
