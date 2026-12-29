/** ModelTicks — which models of an account are used. */
import { Section } from '@dominevo/viewer-kit'
import React from 'react'
import { CardLabel, CardNote } from '../SettingsText.js'
import { useChatText } from '../use-chat-text.js'
import type { OwnModel } from './own-accounts.js'
import { TickRow } from './OwnRow.js'

export interface ModelTicksProps {
  readonly models: readonly Pick<OwnModel, 'id' | 'label' | 'images'>[]
  readonly picked: ReadonlySet<string>
  readonly disabled: boolean
  readonly onChange: (picked: ReadonlySet<string>) => void
}

export function ModelTicks(props: ModelTicksProps): React.JSX.Element {
  const { models, picked, disabled, onChange } = props
  const text = useChatText()
  const toggle = (id: string): void =>
    onChange(
      new Set(picked.has(id) ? [...picked].filter((other) => other !== id) : [...picked, id]),
    )
  return (
    <>
      <CardLabel>{text('chat.own.models.use')}</CardLabel>
      <Section testID="chat-own-models">
        {models.map(({ id, label, images }, index) => (
          <TickRow
            key={id}
            testID={`chat-own-model-${id}`}
            title={label}
            detail={text(images ? 'chat.own.models.sees' : 'chat.own.models.text')}
            checked={picked.has(id)}
            disabled={disabled}
            last={index === models.length - 1}
            onPress={() => toggle(id)}
          />
        ))}
      </Section>
      <CardNote>{text('chat.own.models.note')}</CardNote>
    </>
  )
}
