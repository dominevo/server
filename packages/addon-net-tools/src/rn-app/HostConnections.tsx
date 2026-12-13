/**
 * HostConnections — "Connections" on a host page: one Terminal row (only while the host's Terminal switch is on),
 * one row per share with its protocol badge and folder, and "Add file connection". A row opens that connection
 * as a full page of its own.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useConfirm, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { ActionButton, Block, CardRow, Muted, Primary } from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText } from './net-model.js'
import type { NetHostRow } from './net-schemas.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'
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
  onChanged,
}: {
  readonly host: NetHostRow
  readonly onOpen: (ref: ConnectionRef) => void
  readonly onAddShare: () => void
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
          <Primary text={t('net.hostbar.terminal')} />
          <Muted text={`SSH · ${String(host.terminal.port)}`} />
        </CardRow>
      ) : null}
      {host.shares.map((share, index) => (
        <CardRow
          key={share.id}
          first={!host.terminal.ssh && index === 0}
          onPress={() => onOpen({ kind: 'files', shareId: share.id })}
        >
          <View style={styles.head}>
            <Primary text={share.label ?? share.name} />
            <Badge text={share.kind.toUpperCase()} />
          </View>
          <Muted text={share.startPath === '' ? '/' : share.startPath} />
          <View style={styles.remove}>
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

function Badge({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={[styles.badge, { backgroundColor: colors.surfaceHover, borderColor: colors.border }]}
    >
      <Text style={[styles.badgeText, { color: colors.foregroundMuted }]}>{text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badge: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  remove: { alignItems: 'flex-start' },
})
