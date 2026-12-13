/**
 * IdentityEditor — one sign-in (an identity of the hub's keychain), a pushed screen with Save / Discard.
 * A secret already stored is never shown, and a typed private key is hidden once accepted: a field left empty keeps it, a typed value replaces it.
 */
import React, { useState } from 'react'
import { Section, SelectRow } from '@dominevo/viewer-kit'
import { ActionButton, Field, Muted, PushedFrame, ReadWarning } from './NetUi.js'
import { useNetActions } from './net-api.js'
import {
  errorText,
  identityDraftOf,
  isIdentityValid,
  NEW_IDENTITY_DRAFT,
  toIdentityBody,
  type IdentityDraft,
} from './net-model.js'
import type { NetIdentityRow } from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export function IdentityEditor({
  identity,
  usedBy = [],
  onClose,
  onSaved,
}: {
  /** `null` = a new sign-in. */
  readonly identity: NetIdentityRow | null
  /** The hosts that use this sign-in, said above the fields so a change is made knowing who it reaches. */
  readonly usedBy?: readonly string[]
  readonly onClose: () => void
  readonly onSaved: (saved: NetIdentityRow) => void
}): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const initial = identity === null ? NEW_IDENTITY_DRAFT : identityDraftOf(identity)
  const [draft, setDraft] = useState<IdentityDraft>(initial)
  const [busy, setBusy] = useState(false)
  /** Once the key is entered its text is hidden; only "key set" shows. */
  const [keyHidden, setKeyHidden] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const patch = (change: Partial<IdentityDraft>): void => setDraft((d) => ({ ...d, ...change }))
  const valid = isIdentityValid(draft, identity)
  const keeps = identity !== null

  const save = (): void => {
    setBusy(true)
    setProblem(null)
    actions.saveIdentity(toIdentityBody(draft)).then(
      (saved) => {
        setBusy(false)
        onSaved(saved)
      },
      (err: unknown) => {
        setBusy(false)
        setProblem(errorText(err))
      },
    )
  }

  return (
    <PushedFrame
      title={identity === null ? t('net.identity.new') : t('net.identity.edit')}
      onClose={onClose}
      testID="net-identity-editor"
      footer={
        <>
          <ActionButton label={t('net.discard')} onPress={onClose} />
          <ActionButton
            label={t('net.save')}
            tone="primary"
            disabled={!valid || busy}
            onPress={save}
          />
        </>
      }
    >
      <Section>
        <SelectRow
          label={t('net.identity.method')}
          options={[
            { value: 'password', label: t('net.identity.methodPassword') },
            { value: 'key', label: t('net.identity.methodKey') },
          ]}
          value={draft.method}
          onChange={(method) => patch({ method })}
          last
        />
      </Section>
      <Field
        label={t('net.identity.label')}
        value={draft.label}
        onChangeText={(label) => patch({ label })}
      />
      <Field
        label={t('net.identity.username')}
        value={draft.username}
        onChangeText={(username) => patch({ username })}
      />
      {draft.method === 'password' ? (
        <Field
          label={t('net.identity.password')}
          value={draft.password}
          secure
          onChangeText={(password) => patch({ password })}
          {...(keeps && identity.hasPassword ? { hint: t('net.identity.keepSecret') } : {})}
        />
      ) : (
        <>
          {keyHidden && draft.privateKey !== '' ? (
            <>
              <Muted text={t('net.identity.keySet')} />
              <ActionButton
                label={t('net.identity.keyReplace')}
                onPress={() => {
                  patch({ privateKey: '' })
                  setKeyHidden(false)
                }}
              />
            </>
          ) : (
            <>
              <Field
                label={t('net.identity.privateKey')}
                value={draft.privateKey}
                multiline
                onChangeText={(privateKey) => patch({ privateKey })}
                {...(keeps && identity.hasPrivateKey ? { hint: t('net.identity.keepSecret') } : {})}
              />
              {draft.privateKey === '' ? null : (
                <ActionButton label={t('net.identity.keyUse')} onPress={() => setKeyHidden(true)} />
              )}
            </>
          )}
          <Field
            label={t('net.identity.passphrase')}
            value={draft.passphrase}
            secure
            onChangeText={(passphrase) => patch({ passphrase })}
            {...(keeps && identity.hasPassphrase ? { hint: t('net.identity.keepSecret') } : {})}
          />
        </>
      )}
      {usedBy.length === 0 ? null : (
        <Muted text={t('net.identity.usedBy', { hosts: usedBy.join(', ') })} />
      )}
      <Muted text={t('net.identity.vaultNote')} />
      {problem === null ? null : (
        <ReadWarning tone="danger" title={t('net.saveFailed')} message={problem} />
      )}
    </PushedFrame>
  )
}
