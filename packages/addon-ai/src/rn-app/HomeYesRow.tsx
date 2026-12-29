/** HomeYesRow — who may be sent the data of the home: seen here, and taken back in the sheet behind it. */
import { Section } from '@dominevo/viewer-kit'
import React from 'react'
import { namesOf } from './home-names.js'
import { Row } from './kit-parts.js'
import { useChatText } from './use-chat-text.js'
import type { HomeReader } from './use-home-reader.js'
import { type HomeYes, useHomeYes } from './use-home-yes.js'
import { useYesSheet } from './use-yes-sheet.js'

export function HomeYesRow({ home }: { readonly home: HomeReader }): React.JSX.Element {
  const text = useChatText()
  const { yes, readAgain, takeBack } = useHomeYes(home)
  const services =
    yes.kind === 'read' && yes.services.length > 0 ? namesOf(text, yes.services) : null
  const { open, sheet } = useYesSheet(services, takeBack)
  const said: Readonly<Record<HomeYes['kind'], string>> = {
    reading: '…',
    unread: text('chat.settings.unread'),
    read:
      services === null
        ? text('chat.home.yes.none')
        : text('chat.home.yes.to', { service: services }),
  }
  const unread = yes.kind === 'unread'
  return (
    <>
      <Section testID="chat-home-yes">
        <Row
          testID="chat-home-yes-row"
          label={text('chat.home.given.title')}
          description={said[yes.kind]}
          value={unread ? text('chat.retry') : undefined}
          action={unread}
          last
          onPress={unread ? readAgain : yes.kind === 'read' ? open : undefined}
        />
      </Section>
      {sheet}
    </>
  )
}
