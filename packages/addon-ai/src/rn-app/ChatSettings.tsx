/**
 * ChatSettings — the settings of the Chat app, over the chat, which stays as it is under them (planning#1665): who
 * answers the new chats, the person's own accounts (planning#1699), and who may be sent the data of the home.
 */
import React, { useState } from 'react'
import { HomeYesRow } from './HomeYesRow.js'
import { AccountPage } from './own/AccountPage.js'
import { AddAccount } from './own/AddAccount.js'
import { OwnSection, servicesLeft } from './own/OwnSection.js'
import { SettingsPage } from './SettingsPage.js'
import { CardLabel } from './SettingsText.js'
import { UsualRow } from './UsualRow.js'
import type { ChatView } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'
import { useKeptChats } from './use-kept-chats.js'

type Page =
  | { readonly kind: 'settings' }
  | { readonly kind: 'add' }
  | { readonly kind: 'account'; readonly id: string }

const SETTINGS: Page = { kind: 'settings' }

export interface ChatSettingsProps {
  readonly view: ChatView
  /** Opened at this account, from a chat that needs it; `null` = at the settings. */
  readonly account: string | null
  readonly onClose: () => void
}

export function ChatSettings({ view, account, onClose }: ChatSettingsProps): React.JSX.Element {
  const text = useChatText()
  const { choices, usual, home, availabilityOf, accounts } = view
  const { own, hub } = accounts
  const [page, setPage] = useState<Page>(
    account === null ? SETTINGS : { kind: 'account', id: account },
  )
  const chats = useKeptChats(view.past)
  const close = (): void => (account === null ? setPage(SETTINGS) : onClose())
  const opened = page.kind === 'account' ? page.id : null
  const shown = own?.accounts.find(({ accountId }) => accountId === opened)

  if (own !== null && shown !== undefined)
    return (
      <AccountPage
        key={shown.accountId}
        view={accounts}
        account={shown}
        own={own}
        ownFirst={usual.choice?.ownFirst ?? true}
        chats={chats}
        onBack={close}
      />
    )
  if (own !== null && page.kind === 'add')
    return <AddAccount view={accounts} services={servicesLeft(own)} usual={usual} onClose={close} />
  // A model that is gone can be left here too. Where nobody can be picked there is no row.
  const chosen = usual.choice !== null && usual.choice.chat !== 'auto'
  const usually = choices !== null || chosen
  return (
    <SettingsPage
      testID="chat-settings"
      title={text(usually && own === null ? 'chat.usual.title' : 'chat.settings.title')}
      onBack={onClose}
    >
      {usually && own !== null ? <CardLabel>{text('chat.usual.title')}</CardLabel> : null}
      {usually ? (
        <UsualRow usual={usual} choices={choices ?? []} own={own} availabilityOf={availabilityOf} />
      ) : null}
      {own === null ? null : (
        <OwnSection
          own={own}
          hub={hub}
          usual={usual}
          onOpen={(id) => setPage({ kind: 'account', id })}
          onAdd={() => setPage({ kind: 'add' })}
        />
      )}
      <HomeYesRow home={home} />
    </SettingsPage>
  )
}
