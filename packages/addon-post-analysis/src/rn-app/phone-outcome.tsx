/**
 * phone-outcome — the result line of a one-shot test (push or call): nothing while idle or sending, the success
 * text once sent, the host's own error text when it failed.
 */
import React from 'react'
import { Text } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { CardRow } from './NcUi.js'
import { TYPOGRAPHY } from './nc-tokens.js'

export type PhoneOutcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'sent'; readonly text: string }
  | { readonly kind: 'failed'; readonly error: string }

export function PhoneOutcomeRow({
  outcome,
}: {
  readonly outcome: PhoneOutcome
}): React.JSX.Element | null {
  const { colors } = useKitTheme()
  if (outcome.kind === 'sent') {
    return (
      <CardRow>
        <Text style={{ color: colors.success, fontSize: TYPOGRAPHY.size.sm }}>{outcome.text}</Text>
      </CardRow>
    )
  }
  if (outcome.kind === 'failed') {
    return (
      <CardRow>
        <Text style={{ color: colors.danger, fontSize: TYPOGRAPHY.size.sm }}>{outcome.error}</Text>
      </CardRow>
    )
  }
  return null
}
