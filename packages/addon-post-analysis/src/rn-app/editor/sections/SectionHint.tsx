/** The muted explanatory line under a control, inside a rule-editor `Section`. */
import { useKitTheme } from '@dominevo/viewer-kit'
import { Text } from 'react-native'

import { SPACING } from '../../nc-tokens.js'

interface HintProps {
  readonly text: string
  readonly last?: boolean
  /** `warning`: what the control says is not honoured as it stands. */
  readonly tone?: 'muted' | 'warning'
}

/** The muted explanatory line under a control, inside its `Section`. */
export function Hint({ text, last = false, tone = 'muted' }: HintProps) {
  const { colors } = useKitTheme()
  return (
    <Text
      style={{
        color: tone === 'warning' ? colors.warning : colors.foregroundSubtle,
        fontSize: 12,
        lineHeight: 17,
        paddingHorizontal: SPACING.xl,
        paddingTop: SPACING.xs,
        paddingBottom: last ? SPACING.lg : SPACING.md,
      }}
    >
      {text}
    </Text>
  )
}
