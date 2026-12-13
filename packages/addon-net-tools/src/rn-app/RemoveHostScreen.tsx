/**
 * RemoveHostScreen — the confirm of "Remove host", a screen of its own so it can carry one choice the shared
 * confirm cannot: "Also remove the sign-in X", off by default and offered only when no other host uses that
 * sign-in. It names the host, says what goes with it and what stays.
 */
import React, { useState } from 'react'
import { Section, ToggleRow, useNotice } from '@dominevo/viewer-kit'
import { ActionButton, Muted, PushedFrame, ReadWarning } from './NetUi.js'
import { useNetActions } from './net-api.js'
import { errorText, identityLabel } from './net-model.js'
import type { NetHostRow, NetIdentityRow } from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export function RemoveHostScreen({
  host,
  removableIdentity,
  onClose,
  onRemoved,
}: {
  readonly host: NetHostRow
  /** The host's sign-in when it is used by this host alone (see `removableWithHost`), else `null`. */
  readonly removableIdentity: NetIdentityRow | null
  readonly onClose: () => void
  readonly onRemoved: () => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const notice = useNotice()
  const [alsoSignIn, setAlsoSignIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const remove = (): void => {
    setBusy(true)
    setProblem(null)
    const run = async (): Promise<void> => {
      await actions.removeHost(host.id)
      if (alsoSignIn && removableIdentity !== null) {
        const result = await actions.removeIdentity(removableIdentity.id)
        // The host is gone either way; a sign-in still in use stays, and the person is told.
        if (result.kind === 'in-use')
          notice({ title: t('net.identity.inUse'), message: identityLabel(removableIdentity) })
        else if (result.kind === 'not-found')
          notice({ title: t('net.removeFailed'), message: identityLabel(removableIdentity) })
      }
    }
    run().then(
      () => {
        setBusy(false)
        onRemoved()
      },
      (err: unknown) => {
        setBusy(false)
        setProblem(errorText(err))
      },
    )
  }

  return (
    <PushedFrame
      title={t('net.host.removeTitle', { host: host.label })}
      subtitle={host.address}
      onClose={onClose}
      testID="net-host-remove"
      footer={
        <>
          <ActionButton label={t('net.cancel')} onPress={onClose} />
          <ActionButton label={t('net.remove')} tone="danger" disabled={busy} onPress={remove} />
        </>
      }
    >
      <Muted
        text={
          removableIdentity === null
            ? t('net.host.removeMessage')
            : t('net.host.removeMessageSignIn', { signIn: identityLabel(removableIdentity) })
        }
      />
      {removableIdentity === null ? null : (
        <Section>
          <ToggleRow
            label={t('net.host.alsoRemoveSignIn', { signIn: identityLabel(removableIdentity) })}
            value={alsoSignIn}
            onValueChange={setAlsoSignIn}
            last
          />
        </Section>
      )}
      {problem === null ? null : (
        <ReadWarning tone="danger" title={t('net.removeFailed')} message={problem} />
      )}
    </PushedFrame>
  )
}
