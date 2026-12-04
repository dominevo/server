/**
 * RuleAiSection — the AI sentence of a rule: a switch and the person's own question. A draft edit only;
 * it is saved with the rule (the section itself is stored by `nc.setRuleAi`).
 */
import React from 'react'
import { StyleSheet, TextInput } from 'react-native'
import { ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import type { AiDraft } from './nc-rule-ai.js'
import { Block, CardRow, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function RuleAiSection({
  ai,
  loading,
  onChange,
}: {
  readonly ai: AiDraft
  readonly loading: boolean
  readonly onChange: (next: AiDraft) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  return (
    <Block title={t('app.rules.ai')}>
      <CardRow first>
        <Muted text={loading ? t('app.rules.aiLoading') : t('app.rules.aiHint')} />
      </CardRow>
      <ToggleRow
        label={t('app.rules.aiEnabled')}
        value={ai.enabled}
        onValueChange={(enabled) => onChange({ ...ai, enabled })}
        last
      />
      <CardRow>
        <TextInput
          style={[
            styles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.background,
              borderColor: colors.border,
            },
          ]}
          value={ai.prompt}
          onChangeText={(prompt) => onChange({ ...ai, prompt })}
          accessibilityLabel={t('app.rules.aiPrompt')}
          placeholder={t('app.rules.aiPrompt')}
          placeholderTextColor={colors.foregroundSubtle}
          autoCorrect={false}
        />
      </CardRow>
    </Block>
  )
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
})
