/**
 * LinkSheet — the form of a direct link: pick the key and the switch channel for a new one, set what a
 * short and a long press do. Saving asks the operator first (the Automations section).
 */
import React, { useState } from 'react'
import { SelectRow } from '@dominevo/viewer-kit'
import {
  LINK_PRESS_ACTIONS,
  type CcuLink,
  type LinkEndpoint,
  type LinkPressAction,
} from '../ccu/ccu-schemas.js'
import { endpointLabel } from '../ui/link-labels.js'
import { ActionButton, Block, CardRow, Muted, Primary } from './CcuUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export interface LinkDraft {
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

export function LinkSheet({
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
