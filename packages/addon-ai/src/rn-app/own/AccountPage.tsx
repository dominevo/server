/**
 * AccountPage — one account of the person: how it stands and what to do about it, its models, its key, and its removal,
 * which is always possible (planning#1699).
 */
import { Icon, Section, ToggleRow, useConfirm, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import type { ChatSummary } from '../past/chat-store.js'
import { Button, Row, useDateLocale } from '../kit-parts.js'
import { type BoxAction, NoteBox } from '../NoteBox.js'
import { SettingsPage } from '../SettingsPage.js'
import { CardNote } from '../SettingsText.js'
import { ICON } from '../tokens.js'
import { type ChatText, useChatText } from '../use-chat-text.js'
import { useStillHere } from '../use-still-here.js'
import { KeyPage } from './KeyPage.js'
import { ModelTicks } from './ModelTicks.js'
import {
  chatsUsing,
  type OwnAccount,
  type OwnAccounts,
  type OwnRefusal,
  stateNow,
} from './own-accounts.js'
import {
  accountStatus,
  adviceLines,
  listText,
  refusalText,
  retryText,
  stoppedNote,
} from './own-words.js'
import { ServiceMark } from './ServiceMark.js'
import type { OwnView } from './use-own-accounts.js'
import { useOpenSite } from './use-open-site.js'

interface ModelsPageProps {
  readonly view: OwnView
  readonly account: OwnAccount
  readonly onBack: () => void
}

function ModelsPage({ view: { hub, readAgain }, account, onBack }: ModelsPageProps) {
  const text = useChatText()
  const notice = useNotice()
  const isHere = useStillHere()
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(account.models.flatMap(({ id, picked: on }) => (on ? [id] : []))),
  )
  const [busy, setBusy] = useState(false)
  const changed = account.models.some(({ id, picked: on }) => on !== picked.has(id))
  const save = async (): Promise<void> => {
    setBusy(true)
    const ids = account.models.flatMap(({ id }) => (picked.has(id) ? [id] : []))
    const saved = await hub.setModels(account.accountId, ids)
    await readAgain()
    if (!isHere()) return
    setBusy(false)
    if (saved === 'saved') onBack()
    else notice({ title: refusalText(text, saved, account) })
  }
  return (
    <SettingsPage
      testID="chat-own-models-page"
      title={account.name}
      onBack={onBack}
      foot={
        <Button
          testID="chat-own-save"
          size="lg"
          label={text('chat.own.save')}
          busy={busy}
          disabled={!changed}
          onPress={() => void save()}
        />
      }
    >
      <ModelTicks models={account.models} picked={picked} disabled={busy} onChange={setPicked} />
    </SettingsPage>
  )
}

function NewKeyPage({ view: { hub, readAgain }, account, onBack }: ModelsPageProps) {
  const isHere = useStillHere()
  const [key, setKey] = useState('')
  const [refused, setRefused] = useState<OwnRefusal | null>(null)
  const [busy, setBusy] = useState(false)
  const change = async (typed: string): Promise<void> => {
    setBusy(true)
    const saved = await hub.changeKey(account.accountId, typed)
    await readAgain()
    if (!isHere()) return
    setBusy(false)
    if (saved === 'saved') onBack()
    else setRefused(saved)
  }
  return (
    <KeyPage
      service={account}
      value={key}
      onChange={(value) => {
        setKey(value)
        setRefused(null)
      }}
      refused={refused}
      busy={busy}
      onTry={(typed) => void change(typed)}
      onBack={onBack}
    />
  )
}

export interface RemovalFacts {
  readonly account: OwnAccount
  /** The administrator lets accounts be used, and theirs are asked first: the house takes over. */
  readonly inAutomatic: boolean
  /** Other accounts of theirs stay. */
  readonly others: boolean
  /** `null`: the list of the chats could not be read. */
  readonly chats: readonly ChatSummary[] | null
}

/** What stops with it. Nothing is counted that is not known. */
export function removalText(text: ChatText, facts: RemovalFacts): string {
  const { account, inAutomatic, others, chats } = facts
  const names = account.models.flatMap(({ label, picked }) => (picked ? [label] : []))
  const using = chats === null ? null : chatsUsing(account, chats)
  const stops = [
    ...(names.length === 0
      ? []
      : [
          text('chat.own.remove.who', {
            count: names.length,
            models: listText(text, names),
          }),
        ]),
    ...(inAutomatic ? [text(`chat.own.remove.auto${others ? '.others' : ''}`)] : []),
    ...(using === null
      ? [text('chat.own.remove.chats.unknown')]
      : using === 0
        ? []
        : [text('chat.own.remove.chats', { count: using })]),
  ]
  return [
    text('chat.own.remove.key'),
    ...(stops.length === 0
      ? []
      : [[text('chat.own.remove.stops'), ...stops.map((stop) => `• ${stop}`)].join('\n')]),
    text('chat.own.remove.stays', { company: account.company }),
  ].join('\n\n')
}

export interface AccountPageProps {
  readonly view: OwnView
  readonly own: OwnAccounts
  readonly account: OwnAccount
  readonly ownFirst: boolean
  readonly chats: readonly ChatSummary[] | null
  readonly onBack: () => void
}

export function AccountPage(props: AccountPageProps): React.JSX.Element {
  const { view, own, account, ownFirst, chats, onBack } = props
  const { allowed } = own
  const { hub, readAgain } = view
  const { colors } = useKitTheme()
  const text = useChatText()
  const locale = useDateLocale()
  const confirm = useConfirm()
  const notice = useNotice()
  const openSite = useOpenSite()
  const isHere = useStillHere()
  const [page, setPage] = useState<'account' | 'models' | 'key'>('account')
  const [busy, setBusy] = useState(false)
  const { accountId, name, service, models, usesYourData, keysUrl, limitsUrl } = account
  const back = (): void => setPage('account')
  if (page === 'models') return <ModelsPage view={view} account={account} onBack={back} />
  if (page === 'key') return <NewKeyPage view={view} account={account} onBack={back} />

  const said = { text, locale, now: Date.now() }
  const status = allowed
    ? accountStatus(said, account)
    : { title: text('chat.own.stopped'), detail: '' }
  const advice = allowed ? adviceLines(said, account, ownFirst) : null
  const refused = stateNow(account, said.now) === 'key-refused'

  const run = async (asked: Promise<OwnRefusal | 'saved'>): Promise<OwnRefusal | 'saved'> => {
    setBusy(true)
    const answer = await asked
    await readAgain()
    if (isHere()) setBusy(false)
    return answer
  }
  const tell = (answer: OwnRefusal | 'saved', unheard: string): void => {
    if (answer === 'saved' || !isHere()) return
    notice({ title: answer === 'unheard' ? text(unheard) : refusalText(text, answer, account) })
  }
  const retry = async (): Promise<void> => {
    const answer = await run(hub.retry(accountId))
    if (answer !== 'saved' && isHere()) notice({ title: retryText(text, answer, account) })
  }
  // save-discard: one switch that acts at once, as drawn and approved (planning#1699)
  const setUses = async (on: boolean): Promise<void> =>
    tell(await run(hub.setUsesYourData(accountId, on)), 'chat.own.unsaved')
  const remove = async (): Promise<void> => {
    const facts = {
      account,
      inAutomatic: allowed && ownFirst,
      others: own.accounts.length > 1,
      chats,
    }
    const sure = await confirm({
      title: text('chat.own.remove.title', { name }),
      message: removalText(text, facts),
      confirmLabel: text('chat.own.remove.confirm'),
      cancelLabel: text('chat.own.cancel'),
      destructive: true,
    })
    if (!sure) return
    const answer = await run(hub.remove(accountId))
    if (answer === 'saved' && isHere()) onBack()
    else tell(answer, 'chat.own.remove.unheard')
  }
  const actions: readonly BoxAction[] = [
    refused
      ? { id: 'key', label: text('chat.own.key.change'), onPress: () => setPage('key') }
      : { id: 'retry', label: text('chat.own.retry'), onPress: () => busy || void retry() },
    {
      id: 'site',
      label: text('chat.own.site'),
      onPress: () => openSite(refused ? keysUrl : limitsUrl),
    },
  ]
  const using = models.flatMap(({ label, picked }) => (picked ? [label] : []))
  return (
    <SettingsPage testID="chat-own-page" title={name} onBack={onBack}>
      {advice === null ? null : (
        <NoteBox testID="chat-own-advice" lines={advice} actions={actions} />
      )}
      <Section testID="chat-own-status">
        <Row
          testID="chat-own-status-row"
          leading={<ServiceMark service={service} />}
          label={status.title}
          {...(status.detail === '' ? {} : { description: status.detail })}
          last
        />
      </Section>
      {allowed ? (
        <>
          <Section>
            <Row
              testID="chat-own-models-row"
              label={text('chat.own.models')}
              description={using.length === 0 ? text('chat.own.models.none') : using.join(', ')}
              onPress={() => setPage('models')}
            />
            <Row
              testID="chat-own-key-row"
              label={text('chat.own.key')}
              description={text('chat.own.key.saved')}
              value={text('chat.own.change')}
              last
              onPress={() => setPage('key')}
            />
          </Section>
          <Section>
            <ToggleRow
              label={text('chat.own.uses')}
              description={text('chat.own.uses.detail')}
              switchTestID="chat-own-uses"
              switchAccessibilityLabel={text('chat.own.uses')}
              haptic="action"
              value={usesYourData}
              disabled={busy}
              opacity={1}
              last
              onValueChange={(on) => void setUses(on)}
            />
          </Section>
        </>
      ) : (
        <CardNote>{stoppedNote(text, own)}</CardNote>
      )}
      <Section>
        <Row
          testID="chat-own-remove"
          leading={<Icon name="trash-2" size={ICON.lg} color={colors.danger} />}
          label={text('chat.own.remove')}
          danger
          action
          disabled={busy}
          last
          onPress={() => void remove()}
        />
      </Section>
    </SettingsPage>
  )
}
