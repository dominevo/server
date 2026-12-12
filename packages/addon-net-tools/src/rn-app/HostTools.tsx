/**
 * HostTools — the Tools tab of an opened host: what it is, which node reaches it, its sign-in, the
 * connection test, its confirmed SSH key (the trust flow one tap away) and its shares (add, remove).
 * Removing a share asks first. Edit and Remove of the host itself sit in the host toolbar.
 */
import React from 'react'
import { DataListRow, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { ConnectionTestBlock } from './ConnectionTestBlock.js'
import { ActionButton, Block, Fact, Muted } from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText, pinOf, reachNodeName, shortFingerprint } from './net-model.js'
import type {
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export interface HostToolsProps {
  readonly host: NetHostRow
  readonly known: readonly NetKnownHostRow[]
  readonly identities: readonly NetIdentityRow[]
  readonly directory: NetNodeDirectory | undefined
  readonly onCheckKey: () => void
  readonly onAddShare: () => void
  /** The host or its shares changed on the hub. */
  readonly onChanged: () => void
}

export function HostTools(props: HostToolsProps): React.JSX.Element {
  const { host, known, identities, directory, onCheckKey, onAddShare, onChanged } = props
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const pin = pinOf(host, known)
  const signIn = identities.find((i) => i.id === host.identityId)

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
    <>
      <Block title={t('net.detail.about')}>
        <Fact label={t('net.host.system')} value={t(`net.system.${host.system}`)} />
        <Fact
          label={t('net.host.reachedFrom')}
          value={reachNodeName(host.reachNodeId, directory)}
        />
        <Fact
          label={t('net.host.signIn')}
          value={signIn === undefined ? t('net.host.noSignIn') : signIn.label}
        />
        <Fact
          label={t('net.host.sshPort')}
          value={host.terminal.ssh ? String(host.terminal.port) : t('net.off')}
        />
        {host.group === null ? null : <Fact label={t('net.host.group')} value={host.group} />}
        {host.tags.length === 0 ? null : (
          <Fact label={t('net.host.tags')} value={host.tags.join(', ')} />
        )}
      </Block>
      <ConnectionTestBlock
        target={{
          address: host.address,
          port: host.terminal.port,
          reachNodeId: host.reachNodeId,
          identityId: host.identityId,
          hostId: host.id,
        }}
      />
      <Block title={t('net.detail.hostKey')}>
        <Fact
          label={t('net.detail.keyState')}
          value={
            pin === null
              ? t('net.key.notConfirmed')
              : `${pin.hostKey.keyType} · ${shortFingerprint(pin.hostKey.sha256)}`
          }
        />
        <ActionButton
          label={pin === null ? t('net.key.check') : t('net.key.recheck')}
          icon="info"
          onPress={onCheckKey}
        />
      </Block>
      <Block
        title={t('net.detail.shares')}
        action={<ActionButton label={t('net.share.add')} icon="plus" onPress={onAddShare} />}
      >
        {host.shares.length === 0 ? (
          <Muted text={t('net.detail.noShares')} />
        ) : (
          host.shares.map((share) => (
            <DataListRow
              key={share.id}
              title={share.label ?? share.name}
              subtitle={share.kind.toUpperCase()}
              thumbnail={{ glyph: 'archive' }}
              badges={share.readOnly ? [{ label: t('net.share.readOnly'), muted: true }] : []}
              menu={[
                {
                  id: 'remove',
                  label: t('net.remove'),
                  icon: 'trash',
                  destructive: true,
                  onPress: () => void removeShare(share.id, share.label ?? share.name),
                },
              ]}
            />
          ))
        )}
      </Block>
    </>
  )
}
