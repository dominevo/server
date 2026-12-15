/**
 * ToolsPane — the Tools section of a host: its status (the checks and what still needs doing) and the
 * transfers of the caller.
 */
import React from 'react'
import { StyleSheet } from 'react-native'
import { KitScreenScroll } from '@dominevo/viewer-kit'
import { HostStatus } from './HostStatus.js'
import { TransfersList } from './TransfersList.js'
import type { NetHostRow, NetKnownHostRow } from './net-schemas.js'
import { pinOf } from './net-model.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'

export function ToolsPane({
  host,
  hosts,
  known,
  onCheckFingerprint,
  onFixSignIn,
  onAddShare,
  onChanged,
}: {
  readonly host: NetHostRow
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly NetKnownHostRow[]
  readonly onCheckFingerprint: () => void
  readonly onFixSignIn: () => void
  readonly onAddShare: () => void
  readonly onChanged: () => void
}): React.JSX.Element {
  return (
    <KitScreenScroll contentContainerStyle={styles.page}>
      <HostStatus
        host={host}
        fingerprint={pinOf(host, known)?.hostKey.sha256 ?? null}
        signInRevision={0}
        onCheckFingerprint={onCheckFingerprint}
        onFixSignIn={onFixSignIn}
        onAddShare={onAddShare}
        onChanged={onChanged}
      />
      <TransfersList hosts={hosts} active />
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({ page: { padding: SCREEN_GUTTER, gap: SPACING['2xl'] } })
