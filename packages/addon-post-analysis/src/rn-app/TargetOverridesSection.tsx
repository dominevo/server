/**
 * TargetOverridesSection — per-notifier settings of one rule: a priority, the title and body, and whether
 * the notification carries buttons, for each of the person's own notifiers the rule delivers to. A draft
 * edit only; `nc-rule-extras` turns it into the whole `targetOverrides` map on Save.
 */
import React from 'react'
import { StyleSheet, Text, TextInput } from 'react-native'
import { SelectRow, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { EMPTY_OVERRIDE, NC_PRIORITIES, setOverride, type RuleExtras } from './nc-rule-extras.js'
import { Block, CardRow, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const INHERIT = 0

export interface OverrideTarget {
  readonly id: string
  readonly name: string
}

export function TargetOverridesSection({
  extras,
  targets,
  onChange,
}: {
  readonly extras: RuleExtras
  readonly targets: readonly OverrideTarget[]
  readonly onChange: (next: RuleExtras) => void
}): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  if (targets.length === 0) return null
  const inputStyle = [
    styles.input,
    {
      color: colors.foreground,
      backgroundColor: colors.background,
      borderColor: colors.border,
    },
  ]
  return (
    <Block title={t('app.rules.overrides')}>
      <CardRow first>
        <Muted text={t('app.rules.overridesHint')} />
      </CardRow>
      {targets.map((target) => {
        const o = extras.overrides[target.id] ?? EMPTY_OVERRIDE
        return (
          <React.Fragment key={target.id}>
            <CardRow>
              <Text style={[styles.name, { color: colors.foreground }]}>{target.name}</Text>
            </CardRow>
            <SelectRow<number>
              label={t('app.rules.overridePriority')}
              value={o.priority ?? INHERIT}
              onChange={(v) =>
                onChange(
                  setOverride(extras, target.id, {
                    priority: v === INHERIT ? undefined : v,
                  }),
                )
              }
              options={[
                { value: INHERIT, label: t('app.rules.overrideInherit') },
                ...NC_PRIORITIES.map((p) => ({
                  value: p,
                  label: t(`app.rules.priority.${p}`),
                })),
              ]}
              last
            />
            <CardRow>
              <TextInput
                style={inputStyle}
                value={o.title}
                onChangeText={(title) => onChange(setOverride(extras, target.id, { title }))}
                accessibilityLabel={t('app.rules.templateTitle')}
                placeholder={t('app.rules.templateTitle')}
                placeholderTextColor={colors.foregroundSubtle}
                autoCorrect={false}
              />
            </CardRow>
            <CardRow>
              <TextInput
                style={inputStyle}
                value={o.body}
                onChangeText={(body) => onChange(setOverride(extras, target.id, { body }))}
                accessibilityLabel={t('app.rules.templateBody')}
                placeholder={t('app.rules.templateBody')}
                placeholderTextColor={colors.foregroundSubtle}
                autoCorrect={false}
              />
            </CardRow>
            <ToggleRow
              label={t('app.rules.overrideNoButtons')}
              value={o.noActions}
              onValueChange={(noActions) => onChange(setOverride(extras, target.id, { noActions }))}
              last
            />
          </React.Fragment>
        )
      })}
    </Block>
  )
}

const styles = StyleSheet.create({
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: '600' },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
})
