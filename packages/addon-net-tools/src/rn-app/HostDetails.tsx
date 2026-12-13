/**
 * HostDetails — the facts of a host page, each with the one action that changes it: the sign-in (Edit), the
 * fingerprint (Check), the system and SSH port, the node that reaches it, and Edit host / Remove host.
 */
import React from 'react'
import { ActionButton, Block, CardRow, Fact } from './NetUi.js'
import { reachNodeName, shortFingerprint } from './net-model.js'
import type {
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export function HostDetails({
  host,
  pin,
  signIn,
  directory,
  onEditSignIn,
  onCheckFingerprint,
  onEdit,
  onRemove,
}: {
  readonly host: NetHostRow
  readonly pin: NetKnownHostRow | null
  readonly signIn: NetIdentityRow | undefined
  readonly directory: NetNodeDirectory | undefined
  readonly onEditSignIn: () => void
  readonly onCheckFingerprint: () => void
  readonly onEdit: () => void
  readonly onRemove: () => void
}): React.JSX.Element {
  const t = useNetT()
  return (
    <>
      <Block title={t('net.detail.about')}>
        <CardRow first>
          <Fact
            label={t('net.host.signIn')}
            value={signIn === undefined ? t('net.host.noSignIn') : signIn.label}
          />
          <ActionButton
            label={signIn === undefined ? t('net.action.addSignIn') : t('net.edit')}
            icon="pencil"
            onPress={onEditSignIn}
          />
        </CardRow>
        <CardRow>
          <Fact
            label={t('net.detail.hostKey')}
            value={
              pin === null
                ? t('net.key.notConfirmed')
                : `${pin.hostKey.keyType} · ${shortFingerprint(pin.hostKey.sha256)}`
            }
          />
          <ActionButton label={t('net.key.check')} icon="info" onPress={onCheckFingerprint} />
        </CardRow>
        <CardRow>
          <Fact
            label={t('net.host.system')}
            value={`${t(`net.system.${host.system}`)} · ${t('net.host.sshPort')} ${String(host.terminal.port)}`}
          />
          <Fact
            label={t('net.host.reachedFrom')}
            value={reachNodeName(host.reachNodeId, directory)}
          />
          {host.group === null ? null : <Fact label={t('net.host.group')} value={host.group} />}
          {host.tags.length === 0 ? null : (
            <Fact label={t('net.host.tags')} value={host.tags.join(', ')} />
          )}
          <ActionButton label={t('net.host.editHost')} icon="pencil" onPress={onEdit} />
        </CardRow>
      </Block>
      <ActionButton label={t('net.host.remove')} icon="trash" tone="danger" onPress={onRemove} />
    </>
  )
}
