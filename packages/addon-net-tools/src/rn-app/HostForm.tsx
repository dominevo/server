/**
 * HostForm — add or edit one host, a pushed screen with ONE draft and Save / Discard (Discard restores the
 * hub's state; nothing is written from a field's change). Adding also offers "check what it offers" (the
 * chosen node probes the well-known service ports) and creates the first SFTP share on request. Changing
 * the address or the SSH port of a host whose key is confirmed warns that the key is forgotten.
 *
 * The draft lives in the caller (the section keeps it while the sign-in editor is pushed over this screen).
 */
import React, { useState } from 'react'
import { Section, SelectRow, ToggleRow } from '@dominevo/viewer-kit'
import { ConnectionTestBlock } from './ConnectionTestBlock.js'
import { ActionButton, Block, CardRow, Field, Muted, PushedFrame, ReadWarning } from './NetUi.js'
import { useNetActions } from './net-api.js'
import {
  draftDropsKey,
  errorText,
  identityLabel,
  isDraftDirty,
  isDraftValid,
  NO_SIGN_IN,
  parseSystem,
  portOf,
  reachNodeOptions,
  toCreateBody,
  toUpdateBody,
  type HostDraft,
} from './net-model.js'
import {
  NET_HOST_SYSTEMS,
  type NetHostRow,
  type NetIdentityRow,
  type NetNodeDirectory,
  type NetOffersResult,
} from './net-schemas.js'
import { useNetT } from './use-net-t.js'

export interface HostFormProps {
  /** `null` = a new host. */
  readonly host: NetHostRow | null
  readonly initial: HostDraft
  readonly draft: HostDraft
  readonly onDraft: (next: HostDraft) => void
  readonly identities: readonly NetIdentityRow[]
  readonly directory: NetNodeDirectory | undefined
  /** The host's SSH key is confirmed (edit only). */
  readonly pinned: boolean
  readonly onNewIdentity: () => void
  readonly onClose: () => void
  readonly onSaved: (host: NetHostRow | null) => void
}

export function HostForm(props: HostFormProps): React.JSX.Element {
  const {
    host,
    initial,
    draft,
    onDraft,
    identities,
    directory,
    pinned,
    onNewIdentity,
    onClose,
    onSaved,
  } = props
  const t = useNetT()
  const actions = useNetActions()
  const [offers, setOffers] = useState<NetOffersResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [sftp, setSftp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const patch = (change: Partial<HostDraft>): void => onDraft({ ...draft, ...change })
  const valid = isDraftValid(draft)
  const dirty = isDraftDirty(draft, initial)
  const portBad = draft.port.trim() !== '' && portOf(draft.port) === null
  const dropsKey = host !== null && draftDropsKey(draft, host, pinned)
  const nodeOptions = reachNodeOptions(directory, draft.reachNodeId)

  const checkOffers = (): void => {
    setChecking(true)
    setProblem(null)
    actions.checkOffers(draft.address.trim(), draft.reachNodeId).then(
      (result) => {
        setChecking(false)
        setOffers(result)
        const answers = (service: string): boolean =>
          result.offers.some((o) => o.service === service && o.probe.open)
        patch({ ssh: answers('ssh') })
        setSftp(answers('sftp') || answers('ssh'))
      },
      (err: unknown) => {
        setChecking(false)
        setProblem(errorText(err))
      },
    )
  }

  const save = (): void => {
    setBusy(true)
    setProblem(null)
    const run = async (): Promise<NetHostRow | null> => {
      if (host !== null) return actions.updateHost(toUpdateBody(host, draft))
      const created = await actions.createHost(toCreateBody(draft))
      if (sftp) await actions.addShare(created.id, 'files')
      return created
    }
    run().then(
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

  const openOffers = (offers?.offers ?? []).filter((o) => o.probe.open)

  return (
    <PushedFrame
      title={host === null ? t('net.host.add') : t('net.host.edit')}
      {...(host === null ? {} : { subtitle: host.label })}
      onClose={onClose}
      testID="net-host-form"
      footer={
        <>
          <ActionButton
            label={t('net.discard')}
            onPress={() => (host === null || !dirty ? onClose() : onDraft(initial))}
          />
          <ActionButton
            label={t('net.save')}
            tone="primary"
            disabled={!valid || (host !== null && !dirty) || busy}
            onPress={save}
          />
        </>
      }
    >
      <Field
        label={t('net.host.name')}
        value={draft.label}
        onChangeText={(label) => patch({ label })}
      />
      <Field
        label={t('net.host.address')}
        hint={t('net.host.addressHint')}
        value={draft.address}
        onChangeText={(address) => {
          setOffers(null)
          patch({ address })
        }}
      />
      <Section>
        <SelectRow
          label={t('net.host.system')}
          options={NET_HOST_SYSTEMS.map((value) => ({ value, label: t(`net.system.${value}`) }))}
          value={draft.system}
          onChange={(value) => patch({ system: parseSystem(value) })}
          last={nodeOptions.length <= 1}
        />
        {nodeOptions.length > 1 ? (
          <SelectRow
            label={t('net.host.reachedFrom')}
            options={nodeOptions}
            value={draft.reachNodeId}
            onChange={(reachNodeId) => {
              setOffers(null)
              patch({ reachNodeId })
            }}
            last
          />
        ) : null}
      </Section>
      <Section>
        <SelectRow
          label={t('net.host.signIn')}
          options={[
            { value: NO_SIGN_IN, label: t('net.host.noSignIn') },
            ...identities.map((i) => ({ value: i.id, label: identityLabel(i) })),
          ]}
          value={draft.identityId}
          onChange={(identityId) => patch({ identityId })}
          last
        />
      </Section>
      <ActionButton label={t('net.identity.add')} icon="plus" onPress={onNewIdentity} />
      <Muted text={t('net.host.signInHint')} />
      <ConnectionTestBlock
        target={{
          address: draft.address.trim(),
          port: portOf(draft.port) ?? 22,
          reachNodeId: draft.reachNodeId,
          identityId: draft.identityId === NO_SIGN_IN ? null : draft.identityId,
          ...(host === null ? {} : { hostId: host.id }),
        }}
      />
      {host === null ? null : (
        <>
          <Field
            label={t('net.host.group')}
            value={draft.group}
            onChangeText={(group) => patch({ group })}
          />
          <Field
            label={t('net.host.tags')}
            hint={t('net.host.tagsHint')}
            value={draft.tags}
            onChangeText={(tags) => patch({ tags })}
          />
          <Field
            label={t('net.host.sshPort')}
            numeric
            value={draft.port}
            onChangeText={(port) => patch({ port })}
            {...(portBad ? { error: t('net.host.badPort') } : {})}
          />
        </>
      )}
      {dropsKey ? <ReadWarning title={t('net.host.dropsKey')} message="" /> : null}
      {host === null ? (
        <Block title={t('net.host.offers')}>
          <CardRow first>
            <ActionButton
              label={checking ? t('net.host.checking') : t('net.host.check')}
              icon="search"
              disabled={draft.address.trim().length === 0 || checking}
              onPress={checkOffers}
            />
            {offers === null ? (
              <Muted text={t('net.host.checkHint')} />
            ) : (
              <Muted
                text={
                  openOffers.length === 0
                    ? t('net.host.nothingAnswers')
                    : openOffers.map((o) => `${o.service} ${String(o.probe.port)}`).join(' · ')
                }
              />
            )}
          </CardRow>
        </Block>
      ) : null}
      <Section>
        <ToggleRow
          label={t('net.host.useSsh')}
          value={draft.ssh}
          onValueChange={(ssh) => patch({ ssh })}
          last={host !== null}
        />
        {host === null ? (
          <ToggleRow label={t('net.host.sftpShare')} value={sftp} onValueChange={setSftp} last />
        ) : null}
      </Section>
      {host === null ? <Muted text={t('net.host.laterNote')} /> : null}
      {problem === null ? null : (
        <ReadWarning tone="danger" title={t('net.saveFailed')} message={problem} />
      )}
    </PushedFrame>
  )
}
