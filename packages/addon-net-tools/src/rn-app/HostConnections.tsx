/**
 * HostConnections — "Connections" on a host page: one Terminal row (only while the host's Terminal switch is on),
 * one row per share with its protocol badge and folder, and "Add file connection". A row opens that connection
 * as a full page of its own.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useConfirm, useNotice } from '@dominevo/viewer-kit'
import { ActionButton, Block, CardRow, Muted, Primary } from './NetUi.js'
import { ProtocolChip } from './ProtocolChip.js'
import { useNetActions } from './net-api.js'
import { errorText } from './net-model.js'
import type { NetHostRow, NetShareRow } from './net-schemas.js'
import { SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

/** The two kinds of connection a host offers; a file connection is one share. */
export type ConnectionRef =
  | { readonly kind: 'terminal' }
  | { readonly kind: 'files'; readonly shareId: string }

/** The key a connection's view is mounted under: host and connection, so several can live side by side. */
export function connectionKey(hostId: string, ref: ConnectionRef): string {
  return `${hostId}/${ref.kind === 'terminal' ? 'terminal' : ref.shareId}`
}

export function HostConnections({
  host,
  onOpen,
  onAddShare,
  onEditShare,
  onChanged,
}: {
  readonly host: NetHostRow
  readonly onOpen: (ref: ConnectionRef) => void
  readonly onAddShare: () => void
  readonly onEditShare: (share: NetShareRow) => void
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()

  const removeShare = async (shareId: string, name: string): Promise<void> => {
    const ok = await confirm({
      title: t('net.share.removeTitle', { name }),
      message: t('net.share.removeMessage', { host: host.label }),
      confirmLabel: t('net.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      await actions.removeShare(host.id, shareId)
      onChanged()
    } catch (err: unknown) {
      notice({ title: t('net.removeFailed'), message: errorText(err) })
    }
  }

  return (
    <Block title={t('net.connections.title')}>
      {host.terminal.ssh ? (
        <CardRow first onPress={() => onOpen({ kind: 'terminal' })}>
          <View style={styles.head}>
            <ProtocolChip kind={{ kind: 'terminal' }} />
            <View style={styles.text}>
              <Primary text={t('net.hostbar.terminal')} />
              <Muted
                text={t('net.connections.port', {
                  port: String(host.terminal.port),
                })}
              />
            </View>
          </View>
        </CardRow>
      ) : null}
      {host.shares.map((share, index) => (
        <CardRow
          key={share.id}
          first={!host.terminal.ssh && index === 0}
          onPress={() => onOpen({ kind: 'files', shareId: share.id })}
        >
          <View style={styles.head}>
            <ProtocolChip kind={{ kind: 'share', protocol: share.protocol }} />
            <View style={styles.text}>
              <Primary text={share.label ?? share.name} />
              <Muted text={share.startPath === '' ? '/' : share.startPath} />
            </View>
          </View>
          <View style={styles.actions}>
            <ActionButton label={t('net.edit')} icon="pencil" onPress={() => onEditShare(share)} />
            <ActionButton
              label={t('net.remove')}
              icon="trash"
              onPress={() => void removeShare(share.id, share.label ?? share.name)}
            />
          </View>
        </CardRow>
      ))}
      <CardRow first={!host.terminal.ssh && host.shares.length === 0}>
        <ActionButton label={t('net.connections.addFile')} icon="plus" onPress={onAddShare} />
      </CardRow>
    </Block>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  text: { flex: 1 },
  actions: { flexDirection: 'row', gap: SPACING.md, alignItems: 'center' },
})
