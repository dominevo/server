/** FirstToggle — whether, under Automatic, the person's own accounts are asked before the models of the house. */
import { ToggleRow } from '@dominevo/viewer-kit'
import React from 'react'
import { useChatText } from '../use-chat-text.js'

export interface FirstToggleProps {
  readonly on: boolean
  readonly busy: boolean
  readonly last: boolean
  readonly onChange: (on: boolean) => void
}

export function FirstToggle({ on, busy, last, onChange }: FirstToggleProps): React.JSX.Element {
  const text = useChatText()
  return (
    <ToggleRow
      label={text('chat.own.first')}
      description={text(on ? 'chat.own.first.on' : 'chat.own.first.off')}
      switchTestID="chat-own-first"
      switchAccessibilityLabel={text('chat.own.first')}
      haptic="action"
      value={on}
      disabled={busy}
      opacity={1}
      last={last}
      onValueChange={onChange}
    />
  )
}
