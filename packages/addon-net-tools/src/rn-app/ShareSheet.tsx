/**
 * ShareSheet — the one sheet that adds AND edits a file connection (a share of a host). The protocol selector
 * is on top, opened on what the host's system suggests; below it only that protocol's fields, then "Test
 * connection" and Save. A protocol no backend on the hub serves stays visible, disabled, with the reason. One
 * draft, saved by one tap (Discard restores what the hub holds); nothing is written from a field's change.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Section, SelectRow, ToggleRow } from '@dominevo/viewer-kit'
import { ProtocolChoice } from './ProtocolGlyph.js'
import { ActionButton, Fact, Field, Muted, PushedFrame, ReadWarning } from './NetUi.js'
import { useNetActions, useProtocols } from './net-api.js'
import { errorText, identityLabel, NO_SIGN_IN, portOf } from './net-model.js'
import {
  fieldsOf,
  isShareDraftDirty,
  isSharePortBad,
  isShareDraftValid,
  newShareDraft,
  SMB_DIALECT_VALUES,
  SMB_ENCRYPTION_VALUES,
  SMB_SIGNING_VALUES,
  shareDraftOf,
  shareSignInId,
  toShareBody,
  type ShareDraft,
} from './net-share.js'
import {
  NET_SHARE_PROTOCOLS,
  type NetConnectionTestRow,
  type NetHostRow,
  type NetIdentityRow,
  type NetShareProtocol,
  type NetShareRow,
} from './net-schemas.js'
import { SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface ShareSheetProps {
  readonly host: NetHostRow
  /** `null` = a new share. */
  readonly share: NetShareRow | null
  readonly identities: readonly NetIdentityRow[]
  readonly onClose: () => void
  /** The share is saved on the hub. */
  readonly onSaved: () => void
}

type TestPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'done'; readonly test: NetConnectionTestRow }
  | { readonly kind: 'failed'; readonly message: string }

const STEP_KEY = {
  reach: 'net.step.reach',
  'host-key': 'net.step.fingerprint',
  'sign-in': 'net.step.signIn',
} as const

export function ShareSheet({
  host,
  share,
  identities,
  onClose,
  onSaved,
}: ShareSheetProps): React.JSX.Element {
  const t = useNetT()
  const actions = useNetActions()
  const protocols = useProtocols(host.reachNodeId)
  const served = protocols.data
  const initial = share === null ? newShareDraft(host, served) : shareDraftOf(share)
  // What the person changed on top of the opening draft: the suggested protocol follows the hub's answer
  // (a new share is not opened on a protocol nobody serves) until the person picks one.
  const [changes, setChanges] = useState<Partial<ShareDraft>>({})
  const draft: ShareDraft = { ...initial, ...changes }
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [test, setTest] = useState<TestPhase>({ kind: 'idle' })

  const patch = (change: Partial<ShareDraft>): void => {
    setChanges({ ...changes, ...change })
    setTest({ kind: 'idle' })
  }
  const fields = fieldsOf(draft.protocol)
  const isServed = (p: NetShareProtocol): boolean => served?.includes(p) === true
  const valid = isShareDraftValid(draft) && isServed(draft.protocol)
  const dirty = isShareDraftDirty(draft, initial)
  const canTest =
    (draft.protocol === 'sftp' || draft.protocol === 'smb') && isServed(draft.protocol)

  const save = (): void => {
    setBusy(true)
    setProblem(null)
    const body = toShareBody(draft)
    const run =
      share === null
        ? actions.addShare(host.id, body)
        : actions.updateShare(host.id, share.id, body)
    run.then(
      () => {
        setBusy(false)
        onSaved()
      },
      (err: unknown) => {
        setBusy(false)
        setProblem(errorText(err))
      },
    )
  }

  const runTest = (): void => {
    setTest({ kind: 'running' })
    actions
      .testConnection({
        address: host.address,
        port: portOf(draft.port) ?? (draft.protocol === 'smb' ? 445 : host.terminal.port),
        ...(draft.protocol === 'smb'
          ? {
              protocol: 'smb',
              shareName: draft.name.trim(),
              smbSigning: draft.smbSigning,
              smbEncryption: draft.smbEncryption,
              smbMinDialect: draft.smbMinDialect,
            }
          : {}),
        reachNodeId: host.reachNodeId,
        identityId: shareSignInId(host, draft),
        hostId: host.id,
      })
      .then(
        (result) => setTest({ kind: 'done', test: result }),
        (err: unknown) => setTest({ kind: 'failed', message: errorText(err) }),
      )
  }

  return (
    <PushedFrame
      title={share === null ? t('net.share.addTitle') : t('net.share.editTitle')}
      subtitle={host.label}
      onClose={onClose}
      testID="net-share-sheet"
      footer={
        <>
          <ActionButton
            label={t('net.discard')}
            onPress={() => (share === null || !dirty ? onClose() : setChanges({}))}
          />
          <ActionButton
            label={share === null ? t('net.share.add') : t('net.save')}
            tone="primary"
            disabled={!valid || (share !== null && !dirty) || busy}
            onPress={save}
          />
        </>
      }
    >
      <Muted text={t('net.share.protocol')} />
      <View style={styles.choices}>
        {NET_SHARE_PROTOCOLS.map((protocol) => (
          <ProtocolChoice
            key={protocol}
            protocol={protocol}
            selected={draft.protocol === protocol}
            disabled={!isServed(protocol)}
            onPress={() => patch({ protocol })}
          />
        ))}
      </View>
      {protocols.error !== null ? (
        <ReadWarning
          title={t('net.share.protocolsFailed')}
          message={protocols.error}
          onRetry={protocols.reload}
        />
      ) : served !== undefined && NET_SHARE_PROTOCOLS.some((p) => !isServed(p)) ? (
        <Muted text={t('net.share.notServed')} />
      ) : null}
      <Field
        label={t(`net.share.nameLabel.${draft.protocol}`)}
        value={draft.name}
        onChangeText={(name) => patch({ name })}
        hint={t(`net.share.nameHint.${draft.protocol}`)}
      />
      <Field
        label={t('net.share.label')}
        value={draft.label}
        onChangeText={(label) => patch({ label })}
      />
      <Field
        label={t('net.share.startPath')}
        value={draft.startPath}
        onChangeText={(startPath) => patch({ startPath })}
        hint={t('net.share.startPathHint')}
      />
      {fields.port ? (
        <Field
          label={t('net.share.port')}
          numeric
          value={draft.port}
          onChangeText={(port) => patch({ port })}
          hint={t('net.share.portHint', {
            port: String(fields.defaultPort ?? host.terminal.port),
          })}
          {...(isSharePortBad(draft) ? { error: t('net.host.badPort') } : {})}
        />
      ) : null}
      {fields.signIn ? (
        <Section>
          <SelectRow
            label={t('net.host.signIn')}
            options={[
              { value: NO_SIGN_IN, label: t('net.share.sameSignIn') },
              ...identities.map((i) => ({ value: i.id, label: identityLabel(i) })),
            ]}
            value={draft.identityId}
            onChange={(identityId) => patch({ identityId })}
            last
          />
        </Section>
      ) : null}
      {draft.protocol === 'smb' ? (
        <>
          <Muted text={t('net.share.smbAdvanced')} />
          <Section>
            <SelectRow
              label={t('net.share.smbSigning')}
              options={SMB_SIGNING_VALUES.map((value) => ({
                value,
                label: t(`net.share.smbSigning.${value}`),
              }))}
              value={draft.smbSigning}
              onChange={(smbSigning) => patch({ smbSigning })}
            />
            <SelectRow
              label={t('net.share.smbEncryption')}
              options={SMB_ENCRYPTION_VALUES.map((value) => ({
                value,
                label: t(`net.share.smbEncryption.${value}`),
              }))}
              value={draft.smbEncryption}
              onChange={(smbEncryption) => patch({ smbEncryption })}
            />
            <SelectRow
              label={t('net.share.smbMinDialect')}
              options={SMB_DIALECT_VALUES.map((value) => ({
                value,
                label: t(`net.share.smbMinDialect.${value}`),
              }))}
              value={draft.smbMinDialect}
              onChange={(smbMinDialect) => patch({ smbMinDialect })}
              last
            />
          </Section>
        </>
      ) : null}
      <Section>
        <ToggleRow
          label={t('net.share.readOnly')}
          value={draft.readOnly}
          onValueChange={(readOnly) => patch({ readOnly })}
          last
        />
      </Section>
      {canTest ? (
        <>
          <ActionButton
            label={test.kind === 'running' ? t('net.test.running') : t('net.share.test')}
            icon="activity"
            disabled={test.kind === 'running'}
            onPress={runTest}
          />
          {test.kind === 'done'
            ? test.test.steps.map((step) => (
                <Fact
                  key={step.step}
                  label={t(STEP_KEY[step.step])}
                  value={step.outcome === 'ok' ? t('net.test.ok') : t('net.test.failed')}
                />
              ))
            : null}
          {test.kind === 'failed' ? (
            <ReadWarning tone="danger" title={t('net.test.callFailed')} message={test.message} />
          ) : null}
        </>
      ) : null}
      {problem === null ? null : (
        <ReadWarning tone="danger" title={t('net.saveFailed')} message={problem} />
      )}
    </PushedFrame>
  )
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
