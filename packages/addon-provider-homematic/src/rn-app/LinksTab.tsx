/**
 * LinksTab — the CCU's direct links (sender channel to receiver channel). A key to switch link can be
 * created, have its short / long press changed, and be deleted; a partial read names the devices it
 * could not read. Every write asks first.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SelectRow } from '@dominevo/viewer-kit'
import {
  CcuLinksResultSchema,
  LINK_PRESS_ACTIONS,
  OkResultSchema,
  type CcuLink,
  type LinkEndpoint,
  type LinkPressAction,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { endpointLabel } from '../ui/link-labels.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { linkMatches } from './ccu-model.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SearchField,
} from './CcuUi.js'
import { SheetFrame } from './SheetFrame.js'
import { SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

interface LinkDraft {
  readonly sender: string
  readonly receiver: string
  readonly short: LinkPressAction
  readonly long: LinkPressAction
}

function endpointOption(endpoint: LinkEndpoint): { value: string; label: string; detail: string } {
  return {
    value: endpoint.address,
    label: endpointLabel(endpoint),
    detail:
      endpoint.deviceName === null
        ? endpoint.address
        : `${endpoint.deviceName} · ${endpoint.address}`,
  }
}

function LinkSheet({
  link,
  senders,
  receivers,
  onClose,
  onSave,
}: {
  readonly link: CcuLink | null
  readonly senders: readonly LinkEndpoint[]
  readonly receivers: readonly LinkEndpoint[]
  readonly onClose: () => void
  readonly onSave: (draft: LinkDraft) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const current = link?.profile?.kind === 'switch' ? link.profile : null
  const [sender, setSender] = useState(link?.sender.address ?? '')
  const [receiver, setReceiver] = useState(link?.receiver.address ?? '')
  const [short, setShort] = useState<LinkPressAction>(current?.short ?? 'toggle')
  const [long, setLong] = useState<LinkPressAction>(current?.long ?? 'toggle')
  const [saving, setSaving] = useState(false)
  const actions = LINK_PRESS_ACTIONS.map((value) => ({ value, label: t(`links.action_${value}`) }))
  const pick = { value: '', label: t('links.pick'), detail: '' }
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave({ sender, receiver, short, long })
    } finally {
      setSaving(false)
    }
  }
  return (
    <SheetFrame
      title={link === null ? t('links.newLink') : t('links.editProfile')}
      onClose={onClose}
      testID="ccu-link-sheet"
    >
      <Block title={t('links.title')}>
        {link === null ? (
          <>
            <CardRow first>
              <Muted text={t('links.fieldSenderHint')} />
              <SelectRow
                label={t('links.fieldSender')}
                value={sender}
                onChange={setSender}
                options={[pick, ...senders.map(endpointOption)]}
                last
              />
            </CardRow>
            <CardRow>
              <Muted text={t('links.fieldReceiverHint')} />
              <SelectRow
                label={t('links.fieldReceiver')}
                value={receiver}
                onChange={setReceiver}
                options={[pick, ...receivers.map(endpointOption)]}
                last
              />
            </CardRow>
          </>
        ) : (
          <CardRow first>
            <Primary text={`${endpointLabel(link.sender)} → ${endpointLabel(link.receiver)}`} />
          </CardRow>
        )}
        <CardRow>
          <SelectRow
            label={t('links.fieldShort')}
            value={short}
            onChange={setShort}
            options={actions}
          />
          <SelectRow
            label={t('links.fieldLong')}
            value={long}
            onChange={setLong}
            options={actions}
            last
          />
        </CardRow>
      </Block>
      <ActionButton
        label={t('links.save')}
        disabled={sender === '' || receiver === '' || saving}
        onPress={() => void save()}
      />
    </SheetFrame>
  )
}

export function LinksTab({
  trpc,
  integrationId,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
}): React.JSX.Element {
  const t = useCcuT()
  const input = useMemo(() => ({ integrationId }), [integrationId])
  const result = useCcuData(trpc, 'listCcuLinks', input, CcuLinksResultSchema)
  const write = useCcuWrite(trpc)
  const [form, setForm] = useState<{ readonly link: CcuLink | null } | null>(null)
  const [search, setSearch] = useState('')
  const data = result.data
  const shown = useMemo(
    () => (data === undefined ? [] : data.links.filter((l) => linkMatches(l, search))),
    [data, search],
  )

  const label = (address: string): string => {
    const all = [...(data?.senders ?? []), ...(data?.receivers ?? [])]
    const found = all.find((endpoint) => endpoint.address === address)
    return found === undefined ? address : endpointLabel(found)
  }

  const save = async (link: CcuLink | null, draft: LinkDraft): Promise<void> => {
    const done = await write({
      action: link === null ? 'createCcuLink' : 'setCcuLinkProfile',
      input: { integrationId, ...draft },
      schema: OkResultSchema,
      title: link === null ? t('links.createTitle') : t('links.profileTitle'),
      message: t(link === null ? 'links.createMessage' : 'links.profileMessage', {
        link: `${label(draft.sender)} → ${label(draft.receiver)}`,
        short: t(`links.action_${draft.short}`),
        long: t(`links.action_${draft.long}`),
      }),
      confirmLabel: link === null ? t('links.createConfirm') : t('links.profileConfirm'),
    })
    if (done !== null) {
      setForm(null)
      result.reload()
    }
  }

  const remove = async (link: CcuLink): Promise<void> => {
    const done = await write({
      action: 'deleteCcuLink',
      input: { integrationId, sender: link.sender.address, receiver: link.receiver.address },
      schema: OkResultSchema,
      title: t('links.deleteTitle'),
      message: t('links.deleteMessage', {
        link: `${endpointLabel(link.sender)} → ${endpointLabel(link.receiver)}`,
      }),
      confirmLabel: t('links.deleteConfirm'),
      destructive: true,
    })
    if (done !== null) result.reload()
  }

  if (result.error !== null) {
    return (
      <ReadWarning title={t('links.loadFailed')} message={result.error} onRetry={result.reload} />
    )
  }
  if (data === undefined) return <BlockSkeleton />
  return (
    <View style={styles.stack}>
      <Muted text={t('links.hint')} />
      {data.failures.length > 0 ? (
        <ReadWarning
          title={t('links.partial', { count: data.failures.length })}
          message={data.failures.map((f) => `${f.deviceName ?? f.address}: ${f.error}`).join('\n')}
        />
      ) : null}
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t('links.searchPlaceholder')}
      />
      <Block
        title={t('links.title')}
        action={
          <ActionButton
            label={t('links.newLink')}
            icon="plus"
            onPress={() => setForm({ link: null })}
          />
        }
      >
        {shown.length === 0 ? (
          <CardRow first>
            <Muted text={data.links.length === 0 ? t('links.none') : t('links.noMatch')} />
          </CardRow>
        ) : (
          shown.map((link, index) => (
            <CardRow key={`${link.sender.address}>${link.receiver.address}`} first={index === 0}>
              <Primary text={endpointLabel(link.sender)} />
              <Muted
                text={
                  link.sender.deviceName === null
                    ? link.sender.address
                    : `${link.sender.deviceName} · ${link.sender.address}`
                }
              />
              <Primary text={`→ ${endpointLabel(link.receiver)}`} />
              <Muted
                text={
                  link.receiver.deviceName === null
                    ? link.receiver.address
                    : `${link.receiver.deviceName} · ${link.receiver.address}`
                }
              />
              {link.name === '' ? null : <Muted text={link.name} />}
              {link.profile === null ? null : link.profile.kind === 'custom' ? (
                <Pill label={t('links.profileCustom')} tone="info" />
              ) : (
                <Muted
                  text={t('links.profileSwitch', {
                    short: t(`links.action_${link.profile.short}`),
                    long: t(`links.action_${link.profile.long}`),
                  })}
                />
              )}
              <View style={styles.row}>
                {link.profile?.kind === 'switch' ? (
                  <ActionButton
                    label={t('links.editProfile')}
                    tone="neutral"
                    onPress={() => setForm({ link })}
                  />
                ) : null}
                <ActionButton
                  label={t('links.delete')}
                  tone="danger"
                  onPress={() => void remove(link)}
                />
              </View>
            </CardRow>
          ))
        )}
      </Block>
      {form === null ? null : (
        <LinkSheet
          link={form.link}
          senders={data.senders}
          receivers={data.receivers}
          onClose={() => setForm(null)}
          onSave={(draft) => save(form.link, draft)}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING['2xl'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
