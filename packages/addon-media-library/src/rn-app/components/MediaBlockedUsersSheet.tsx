/**
 * MediaBlockedUsersSheet — the admin's multi-select of users an item is blocked for. A local draft,
 * one Save (the sheet's own button), Close discards: nothing is written from a tap on a user.
 */
import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { EmptyState, Icon, MenuRow, PickerSheet, useKitTheme } from '@dominevo/viewer-kit'
import { MediaSkeleton } from './MediaSkeleton.js'
import { MediaErrorState } from '../MediaErrorState.js'
import { draftChanged, toggleUser } from '../media-blocks.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useBlockableUsers } from '../use-item-blocks.js'
import { useMediaT } from '../use-media-t.js'
import { SheetCloseButton } from './SheetCloseButton.js'

const SKELETON_ROWS = [0, 1, 2] as const

export interface MediaBlockedUsersSheetProps {
  /** The item's title: the sheet says whose access it edits. */
  readonly title: string
  /** The user ids the item is blocked for now (empty: everyone sees it). */
  readonly saved: readonly string[]
  readonly onSave: (userIds: readonly string[]) => Promise<void>
  readonly onClose: () => void
}

export function MediaBlockedUsersSheet({
  title,
  saved,
  onSave,
  onClose,
}: MediaBlockedUsersSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const users = useBlockableUsers(true)
  const [draft, setDraft] = useState<readonly string[]>(saved)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const changed = draftChanged(saved, draft)
  const save = async (): Promise<void> => {
    setSaving(true)
    setFailed(false)
    try {
      await onSave(draft)
      onClose()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  let body: React.ReactNode
  if (users.data !== undefined) {
    body =
      users.data.length === 0 ? (
        <EmptyState title={t('media.blocks.noUsers')} />
      ) : (
        users.data.map((user) => {
          const on = draft.includes(user.id)
          return (
            <MenuRow
              key={user.id}
              testID={`media-blocks-user-${user.id}`}
              label={user.username}
              selected={on}
              trailing={on ? <Icon name="check" size={18} color={colors.primary} /> : null}
              onPress={() => setDraft((d) => toggleUser(d, user.id))}
            />
          )
        })
      )
  } else if (users.isError) {
    body = (
      <MediaErrorState title={t('media.blocks.usersFailed')} onRetry={() => void users.refetch()} />
    )
  } else {
    body = (
      <View testID="media-blocks-users-pending">
        {SKELETON_ROWS.map((n) => (
          <MediaSkeleton key={n} style={styles.skeleton} />
        ))}
      </View>
    )
  }

  return (
    <PickerSheet
      title={t('media.blocks.sheetTitle', { title })}
      testID="media-blocks-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
          {t('media.blocks.sheetHint')}
        </Text>
        {body}
        {failed ? (
          <Text style={[styles.hint, { color: colors.danger }]}>
            {t('media.blocks.saveFailed')}
          </Text>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          testID="media-blocks-save"
          accessibilityRole="button"
          disabled={!changed || saving}
          onPress={() => void save()}
          style={[
            styles.save,
            { backgroundColor: colors.primary, opacity: changed && !saving ? 1 : 0.4 },
          ]}
        >
          <Text style={[styles.saveText, { color: colors.primaryForeground }]}>
            {t('media.blocks.save')}
          </Text>
        </Pressable>
      </View>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  hint: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.md,
  },
  skeleton: { height: 44, marginHorizontal: SCREEN_GUTTER, marginBottom: SPACING.md },
  footer: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md, paddingBottom: SPACING.xl },
  save: {
    height: 48,
    borderRadius: RADIUS.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
