/**
 * MediaBlockedFor — the admin-only "Blocked for" row on a series or movie page: who cannot see the
 * item (nobody, by default), opening the user picker. Anyone else, and a viewer without the admin
 * kit, sees nothing new. The row is not tappable until the hub has answered: an unknown set must not
 * be edited from an assumed "everyone".
 */
import React, { useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { MenuRow, useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import { HAS_ADMIN_KIT } from '../MediaAdminSection.js'
import { blockedIdsOf, blockedNames } from '../media-blocks.js'
import { TYPOGRAPHY } from '../media-tokens.js'
import { useItemBlocks, useSetItemBlocks } from '../use-item-blocks.js'
import { useMediaT } from '../use-media-t.js'
import { MediaBlockedUsersSheet } from './MediaBlockedUsersSheet.js'

export interface MediaBlockedForProps {
  readonly itemId: string
  readonly title: string
}

function Row({ itemId, title }: MediaBlockedForProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const isAdmin = useKitIsAdmin()
  const blocks = useItemBlocks(isAdmin)
  const setBlocks = useSetItemBlocks()
  const [open, setOpen] = useState(false)
  if (!isAdmin) return null
  const list = blocks.data
  const mine = list?.find((b) => b.itemId === itemId)
  let value: string
  if (list === undefined)
    value = blocks.isError ? t('media.blocks.loadFailed') : t('media.blocks.loading')
  else value = mine === undefined ? t('media.blocks.everyone') : blockedNames(mine.users)
  return (
    <>
      <MenuRow
        testID="media-blocked-for"
        label={t('media.blocks.blockedFor')}
        icon="lock"
        disabled={list === undefined}
        trailing={
          <Text style={[styles.value, { color: colors.foregroundMuted }]} numberOfLines={1}>
            {value}
          </Text>
        }
        onPress={() => setOpen(true)}
      />
      {open && list !== undefined ? (
        <MediaBlockedUsersSheet
          title={title}
          saved={blockedIdsOf(list, itemId)}
          onSave={(ids) => setBlocks.set(itemId, ids)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

export function MediaBlockedFor(props: MediaBlockedForProps): React.JSX.Element | null {
  if (!HAS_ADMIN_KIT) return null
  return <Row {...props} />
}

const styles = StyleSheet.create({
  value: { fontSize: TYPOGRAPHY.size.md, flexShrink: 1 },
})
