/** OwnSection — the person's own accounts in the settings of the Chat, as last told by the hub (planning#1699). */
import { Section, useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Row, useDateLocale } from '../kit-parts.js'
import { CardLabel, CardNote } from '../SettingsText.js'
import { type ChatText, useChatText } from '../use-chat-text.js'
import type { UsualView } from '../use-usual-choice.js'
import { FirstToggle } from './FirstToggle.js'
import type { OwnAccounts } from './own-accounts.js'
import { OwnRow } from './OwnRow.js'
import { accountLine, stoppedNote } from './own-words.js'
import { ServiceMark } from './ServiceMark.js'
import type { OwnHub } from './use-own-hub.js'

export interface OwnSectionProps {
  readonly own: OwnAccounts
  readonly hub: OwnHub
  readonly usual: UsualView
  readonly onOpen: (accountId: string) => void
  readonly onAdd: () => void
}

/** The services the person has no account with yet. */
export const servicesLeft = ({
  allowed,
  services,
  accounts,
}: OwnAccounts): OwnAccounts['services'] =>
  allowed
    ? services.filter(({ service }) => !accounts.some((account) => account.service === service))
    : []

function noteText(text: ChatText, own: OwnAccounts): string {
  if (!own.allowed) return stoppedNote(text, own)
  return text(own.accounts.length === 0 ? 'chat.own.note.none' : 'chat.own.note.some')
}

export function OwnSection(props: OwnSectionProps): React.JSX.Element {
  const { own, hub, usual, onOpen, onAdd } = props
  const text = useChatText()
  const locale = useDateLocale()
  const notice = useNotice()
  const [saving, setSaving] = useState(false)
  const { allowed, accounts } = own
  const said = { text, locale, now: Date.now() }
  const canAdd = servicesLeft(own).length > 0
  const first = allowed && accounts.length > 0 ? (usual.choice?.ownFirst ?? null) : null

  // save-discard: one switch that acts at once, as drawn and approved (planning#1699)
  const setFirst = async (on: boolean): Promise<void> => {
    setSaving(true)
    const saved = await hub.setFirst(on)
    setSaving(false)
    if (saved === 'saved') usual.tookFirst(on)
    else {
      usual.readAgain()
      notice({ title: text('chat.own.unsaved') })
    }
  }
  return (
    <>
      <CardLabel>{text('chat.own.title')}</CardLabel>
      {accounts.length === 0 && !canAdd ? null : (
        <Section testID="chat-own">
          {accounts.map((account, index) => {
            const { words, tone } = allowed
              ? accountLine(said, account)
              : { words: text('chat.own.stopped'), tone: 'plain' as const }
            return (
              <OwnRow
                key={account.accountId}
                testID={`chat-own-account-${account.accountId}`}
                lead={<ServiceMark service={account.service} />}
                title={account.name}
                detail={words}
                tone={tone}
                last={index === accounts.length - 1 && first === null && !canAdd}
                onPress={() => onOpen(account.accountId)}
              />
            )
          })}
          {first === null ? null : (
            <FirstToggle
              on={first}
              busy={saving}
              last={!canAdd}
              onChange={(on) => void setFirst(on)}
            />
          )}
          {canAdd ? (
            <Row
              testID="chat-own-add"
              icon="plus"
              label={text('chat.own.add')}
              last
              onPress={onAdd}
            />
          ) : null}
        </Section>
      )}
      <CardNote>{noteText(text, own)}</CardNote>
    </>
  )
}
