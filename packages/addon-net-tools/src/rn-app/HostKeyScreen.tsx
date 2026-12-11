/**
 * HostKeyScreen — the host-key trust flow, one pushed screen. It asks the host's reach node for its SSH key
 * and judges it against the pin: `unknown` is the one moment the person may trust a key (they read the
 * fingerprint and confirm it), `changed` is a hard stop whose only way on is forgetting the pin (behind a
 * confirm), `pinned` says all is well, `unreachable` says why nothing could be read.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useConfirm, useNotice } from '@dominevo/viewer-kit'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  Fingerprint,
  Muted,
  PushedFrame,
  ReadWarning,
} from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText, hostKeyScreen, refusalKey, type HostKeyScreen as Judged } from './net-model.js'
import type { NetHostRow } from './net-schemas.js'
import { useNetT } from './use-net-t.js'

type Phase =
  | { readonly kind: 'checking' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'judged'; readonly judged: Judged }

export function HostKeyScreen({
  host,
  onClose,
  onChanged,
}: {
  readonly host: NetHostRow
  readonly onClose: () => void
  /** The pin changed on the hub (trusted or forgotten). */
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' })
  const [busy, setBusy] = useState(false)
  const port = host.terminal.port

  const check = useCallback((): void => {
    setPhase({ kind: 'checking' })
    actions.checkHostKey(host.id, port).then(
      (answer) => setPhase({ kind: 'judged', judged: hostKeyScreen(answer) }),
      (err: unknown) => setPhase({ kind: 'failed', message: errorText(err) }),
    )
  }, [actions, host.id, port])

  useEffect(check, [check])

  // One explicit tap pins the key the person read: the operator's confirm, never automatic.
  const trust = (sha256: string): void => {
    setBusy(true)
    actions.trustHostKey(host.id, port, sha256).then(
      (result) => {
        setBusy(false)
        if (result.kind === 'refused') {
          notice({ title: t('net.key.trustRefused'), message: t(refusalKey(result.reason)) })
          return
        }
        onChanged()
        setPhase({ kind: 'judged', judged: { kind: 'pinned', pinned: result.pinned } })
      },
      (err: unknown) => {
        setBusy(false)
        notice({ title: t('net.key.trustRefused'), message: errorText(err) })
      },
    )
  }

  const forget = async (): Promise<void> => {
    const ok = await confirm({
      title: t('net.key.forgetTitle', { host: host.label }),
      message: t('net.key.forgetMessage'),
      confirmLabel: t('net.key.forget'),
      destructive: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await actions.forgetHostKey(host.id, port)
      onChanged()
      check()
    } catch (err: unknown) {
      notice({ title: t('net.key.forgetFailed'), message: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <PushedFrame
      title={t('net.key.title')}
      subtitle={`${host.label} · ${host.address}:${String(port)}`}
      onClose={onClose}
      testID="net-host-key"
    >
      {phase.kind === 'checking' ? <BlockSkeleton /> : null}
      {phase.kind === 'failed' ? (
        <ReadWarning title={t('net.key.checkFailed')} message={phase.message} onRetry={check} />
      ) : null}
      {phase.kind === 'judged' ? (
        <Judgement
          judged={phase.judged}
          busy={busy}
          onTrust={trust}
          onForget={() => void forget()}
          onRetry={check}
        />
      ) : null}
    </PushedFrame>
  )
}

function Judgement({
  judged,
  busy,
  onTrust,
  onForget,
  onRetry,
}: {
  readonly judged: Judged
  readonly busy: boolean
  readonly onTrust: (sha256: string) => void
  readonly onForget: () => void
  readonly onRetry: () => void
}): React.JSX.Element {
  const t = useNetT()
  switch (judged.kind) {
    case 'confirm':
      return (
        <>
          <Muted text={t('net.key.confirmBody')} />
          <Block title={t('net.key.presented')}>
            <Fingerprint keyType={judged.presented.keyType} sha256={judged.presented.sha256} />
          </Block>
          <ActionButton
            label={t('net.key.trust')}
            icon="check"
            tone="primary"
            disabled={busy}
            onPress={() => onTrust(judged.presented.sha256)}
          />
        </>
      )
    case 'changed':
      return (
        <>
          <ReadWarning
            tone="danger"
            title={t('net.key.changedTitle')}
            message={t('net.key.changedBody')}
          />
          <Block title={t('net.key.pinned')}>
            <Fingerprint
              keyType={judged.pinned.hostKey.keyType}
              sha256={judged.pinned.hostKey.sha256}
            />
          </Block>
          <Block title={t('net.key.presentedNow')}>
            <Fingerprint keyType={judged.presented.keyType} sha256={judged.presented.sha256} />
          </Block>
          <ActionButton
            label={t('net.key.forget')}
            icon="trash"
            tone="danger"
            disabled={busy}
            onPress={onForget}
          />
        </>
      )
    case 'pinned':
      return (
        <>
          <Muted text={t('net.key.pinnedBody')} />
          <Block title={t('net.key.pinned')}>
            <Fingerprint
              keyType={judged.pinned.hostKey.keyType}
              sha256={judged.pinned.hostKey.sha256}
            />
          </Block>
          <ActionButton
            label={t('net.key.forget')}
            icon="trash"
            disabled={busy}
            onPress={onForget}
          />
        </>
      )
    case 'unreachable':
      return (
        <ReadWarning title={t('net.key.unreachable')} message={judged.detail} onRetry={onRetry} />
      )
  }
}
