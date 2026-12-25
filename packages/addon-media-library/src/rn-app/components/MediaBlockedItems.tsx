/**
 * MediaBlockedItems — the administration list of blocked series and movies: one row per item with
 * who it is hidden from (tap to edit), a remove button, and an Add entry that searches the library.
 * Nothing is written until the user picker's own Save, or a confirmed remove.
 */
import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  EmptyState,
  Icon,
  MenuRow,
  PickerSheet,
  Section,
  useConfirm,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { MediaSkeleton } from './MediaSkeleton.js'
import { MediaErrorState } from '../MediaErrorState.js'
import {
  blockedIdsOf,
  blockedNames,
  blocksView,
  isBlockableKind,
  type ItemBlock,
} from '../media-blocks.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useItemBlocks, useSetItemBlocks } from '../use-item-blocks.js'
import { useMediaSearch } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaBlockedUsersSheet } from './MediaBlockedUsersSheet.js'
import { SheetCloseButton } from './SheetCloseButton.js'

interface Target {
  readonly itemId: string
  readonly title: string
}

function AddSearchSheet({
  onPick,
  onClose,
}: {
  readonly onPick: (target: Target) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [query, setQuery] = useState('')
  const results = useMediaSearch(query)
  const asked = query.trim().length > 0
  const hits = (results.data ?? []).filter((row) => isBlockableKind(row.kind))
  let body: React.ReactNode = null
  if (!asked) body = <EmptyState icon="search" title={t('media.search.hint')} />
  else if (results.isError)
    body = (
      <MediaErrorState title={t('media.search.failed')} onRetry={() => void results.refetch()} />
    )
  else if (results.data === undefined) body = <MediaSkeleton style={styles.skeleton} />
  else if (hits.length === 0)
    body = <EmptyState icon="search" title={t('media.search.none', { query: query.trim() })} />
  else
    body = hits.map((row) => (
      <MenuRow
        key={row.id}
        testID={`media-blocks-hit-${row.id}`}
        label={row.title}
        trailing={
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>
            {t(row.kind === 'series' ? 'media.blocks.kindSeries' : 'media.blocks.kindMovie')}
          </Text>
        }
        onPress={() => onPick({ itemId: row.id, title: row.title })}
      />
    ))
  return (
    <PickerSheet
      title={t('media.blocks.addTitle')}
      testID="media-blocks-add-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      <View style={styles.inputRow}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('media.search.placeholder')}
          placeholderTextColor={colors.foregroundSubtle}
          accessibilityLabel={t('media.search.placeholder')}
          autoFocus
          autoCorrect={false}
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.foreground,
            },
          ]}
        />
      </View>
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>{body}</ScrollView>
    </PickerSheet>
  )
}

function BlockedRow({
  block,
  onEdit,
  onRemove,
}: {
  readonly block: ItemBlock
  readonly onEdit: () => void
  readonly onRemove: () => void
}): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.row}>
      <View style={styles.rowMain}>
        <MenuRow
          testID={`media-blocked-item-${block.itemId}`}
          label={block.title}
          trailing={
            <Text style={[styles.meta, { color: colors.foregroundMuted }]} numberOfLines={1}>
              {t(block.kind === 'series' ? 'media.blocks.kindSeries' : 'media.blocks.kindMovie')}
              {' · '}
              {blockedNames(block.users)}
            </Text>
          }
          onPress={onEdit}
        />
      </View>
      <Pressable
        testID={`media-blocked-remove-${block.itemId}`}
        accessibilityRole="button"
        accessibilityLabel={t('media.blocks.remove')}
        hitSlop={10}
        onPress={onRemove}
        style={styles.remove}
      >
        <Icon name="x" size={18} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  )
}

export function MediaBlockedItems(): React.JSX.Element {
  const t = useMediaT()
  const blocks = useItemBlocks(true)
  const setBlocks = useSetItemBlocks()
  const confirm = useConfirm()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Target | null>(null)
  const view = blocksView({ data: blocks.data, isError: blocks.isError })
  const list = blocks.data ?? []

  const remove = async (block: ItemBlock): Promise<void> => {
    const ok = await confirm({
      title: t('media.blocks.removeTitle', { title: block.title }),
      message: t('media.blocks.removeMessage'),
      confirmLabel: t('media.blocks.remove'),
      destructive: true,
    })
    if (ok) await setBlocks.set(block.itemId, [])
  }

  let body: React.ReactNode
  if (view === 'loading')
    body = (
      <View testID="media-blocked-pending">
        <MediaSkeleton style={styles.skeleton} />
      </View>
    )
  else if (view === 'error')
    body = (
      <MediaErrorState title={t('media.blocks.loadFailed')} onRetry={() => void blocks.refetch()} />
    )
  else if (view === 'empty') body = <EmptyState title={t('media.blocks.empty')} />
  else
    body = list.map((block) => (
      <BlockedRow
        key={block.itemId}
        block={block}
        onEdit={() => setEditing({ itemId: block.itemId, title: block.title })}
        onRemove={() => void remove(block)}
      />
    ))

  return (
    <Section title={t('media.blocks.title')}>
      {body}
      {view === 'loading' || view === 'error' ? null : (
        <MenuRow
          testID="media-blocked-add"
          label={t('media.blocks.add')}
          icon="plus"
          onPress={() => setAdding(true)}
        />
      )}
      {adding ? (
        <AddSearchSheet
          onPick={(target) => {
            setAdding(false)
            setEditing(target)
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {editing !== null ? (
        <MediaBlockedUsersSheet
          title={editing.title}
          saved={blockedIdsOf(list, editing.itemId)}
          onSave={(ids) => setBlocks.set(editing.itemId, ids)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Section>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  inputRow: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING.md },
  input: {
    height: 44,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
    fontSize: TYPOGRAPHY.size.lg,
  },
  skeleton: { height: 44, marginBottom: SPACING.md },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowMain: { flex: 1 },
  remove: { padding: SPACING.md },
  meta: { fontSize: TYPOGRAPHY.size.sm, flexShrink: 1 },
})
