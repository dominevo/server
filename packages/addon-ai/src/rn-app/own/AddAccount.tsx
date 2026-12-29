/**
 * AddAccount — a new account in three pages: which service, its key, and, once the key was tried, which models. The key
 * is in the state of this piece alone; it is emptied at every step back, and gone when the pages close.
 */
import { Icon, Section, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Button, Row } from '../kit-parts.js'
import { SettingsPage } from '../SettingsPage.js'
import { CardLabel, CardNote } from '../SettingsText.js'
import { ICON } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import { useStillHere } from '../use-still-here.js'
import type { UsualView } from '../use-usual-choice.js'
import { FirstToggle } from './FirstToggle.js'
import { KeyPage } from './KeyPage.js'
import { ModelTicks } from './ModelTicks.js'
import type { FoundModel, OwnRefusal, OwnService } from './own-accounts.js'
import { refusalText } from './own-words.js'
import { ServiceMark } from './ServiceMark.js'
import type { OwnView } from './use-own-accounts.js'

/** Those most people have, drawn first and with what else they are known by. */
const KNOWN: ReadonlySet<string> = new Set(['anthropic', 'openai', 'google'])

interface ServiceRowsProps {
  readonly services: readonly OwnService[]
  readonly testID: string
  readonly detailed: boolean
  readonly onPick: (service: OwnService) => void
}

function ServiceRows(props: ServiceRowsProps): React.JSX.Element | null {
  const { services, testID, detailed, onPick } = props
  const text = useChatText()
  if (services.length === 0) return null
  const detailOf = ({ service, company }: OwnService): string =>
    service === 'openai' ? text('chat.own.by.openai') : company
  return (
    <Section testID={testID}>
      {services.map((one, index) => (
        <Row
          key={one.service}
          testID={`chat-own-service-${one.service}`}
          leading={<ServiceMark service={one.service} />}
          label={one.name}
          {...(detailed ? { description: detailOf(one) } : {})}
          last={index === services.length - 1}
          onPress={() => onPick(one)}
        />
      ))}
    </Section>
  )
}

interface ServicesProps {
  readonly services: readonly OwnService[]
  readonly onPick: (service: OwnService) => void
  readonly onBack: () => void
}

function Services({ services, onPick, onBack }: ServicesProps): React.JSX.Element {
  const text = useChatText()
  const others = services.filter(({ service }) => !KNOWN.has(service))
  return (
    <SettingsPage testID="chat-own-services" title={text('chat.own.add')} onBack={onBack}>
      <ServiceRows
        testID="chat-own-known"
        services={services.filter(({ service }) => KNOWN.has(service))}
        detailed
        onPick={onPick}
      />
      {others.length === 0 ? null : <CardLabel>{text('chat.own.others')}</CardLabel>}
      <ServiceRows testID="chat-own-others" services={others} detailed={false} onPick={onPick} />
      <CardNote>{text('chat.own.add.note')}</CardNote>
    </SettingsPage>
  )
}

export interface AddAccountProps {
  readonly view: OwnView
  readonly services: readonly OwnService[]
  readonly usual: UsualView
  readonly onClose: () => void
}

export function AddAccount({ view, services, usual, onClose }: AddAccountProps): React.JSX.Element {
  const { hub, readAgain } = view
  const { colors } = useKitTheme()
  const text = useChatText()
  const notice = useNotice()
  const isHere = useStillHere()
  const [service, setService] = useState<OwnService | null>(null)
  const [key, setKey] = useState('')
  const [refused, setRefused] = useState<OwnRefusal | null>(null)
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<readonly FoundModel[] | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [first, setFirst] = useState<boolean | null>(null)

  if (service === null) return <Services services={services} onPick={setService} onBack={onClose} />

  const start = (at: OwnService | null): void => {
    setKey('')
    setRefused(null)
    setFound(null)
    setService(at)
  }
  const tryKey = async (typed: string): Promise<void> => {
    setBusy(true)
    const said = await hub.test(service.service, typed)
    if (!isHere()) return
    setBusy(false)
    setRefused(said.status === 'works' ? null : said.why)
    if (said.status !== 'works') return
    setFound(said.models)
    setPicked(new Set(said.models.flatMap(({ id, suggested }) => (suggested ? [id] : []))))
  }
  if (found === null)
    return (
      <KeyPage
        service={service}
        value={key}
        onChange={(value) => {
          setKey(value)
          setRefused(null)
        }}
        refused={refused}
        busy={busy}
        onTry={(typed) => void tryKey(typed)}
        onBack={() => start(null)}
      />
    )

  const kept = usual.choice?.ownFirst ?? null
  const add = async (): Promise<void> => {
    setBusy(true)
    const models = found.flatMap(({ id }) => (picked.has(id) ? [id] : []))
    const said = await hub.add({ service: service.service, key: key.trim(), models })
    const now = await readAgain()
    // Not heard, and yet it may be there: the hub's list says so.
    const isThere = now?.accounts.some((account) => account.service === service.service) === true
    const added = said === 'saved' || (said === 'unheard' && isThere)
    if (added && first !== null && first !== kept) {
      if ((await hub.setFirst(first)) === 'saved') usual.tookFirst(first)
      else usual.readAgain()
    }
    if (!isHere()) return
    setBusy(false)
    if (added) onClose()
    else if (said === 'key-refused') {
      setFound(null)
      setRefused(said)
    } else notice({ title: refusalText(text, said, service) })
  }
  return (
    <SettingsPage
      testID="chat-own-found"
      title={service.name}
      onBack={() => start(service)}
      foot={
        <Button
          testID="chat-own-save"
          size="lg"
          label={text('chat.own.add.save')}
          busy={busy}
          onPress={() => void add()}
        />
      }
    >
      <Section>
        <Row
          testID="chat-own-key-works"
          leading={<Icon name="circle-check" size={ICON.lg} color={colors.success} />}
          label={text('chat.own.key.works')}
          description={text('chat.own.key.works.detail')}
          last
        />
      </Section>
      <ModelTicks models={found} picked={picked} disabled={busy} onChange={setPicked} />
      {kept === null ? null : (
        <Section>
          <FirstToggle on={first ?? kept} busy={busy} last onChange={setFirst} />
        </Section>
      )}
    </SettingsPage>
  )
}
