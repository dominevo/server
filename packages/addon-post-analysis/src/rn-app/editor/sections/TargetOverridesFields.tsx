/**
 * TargetOverridesFields — what ONE of the person's notifiers does differently for this rule: the picture
 * it receives and its own active hours. A draft edit only (the whole `targetOverrides` map is written on
 * Save); an emptied entry is removed so the notifier follows the rule again.
 */
import React from 'react'
import { Text, View } from 'react-native'
import { SelectRow, Section, useKitTheme } from '@dominevo/viewer-kit'
import {
  NcTargetAttachmentSchema,
  type NcSchedule,
  type NcTargetAttachment,
  type NcTargetOverride,
  type NcTargetOverrides,
} from '../../form/nc-wire.js'
import { SPACING, TYPOGRAPHY } from '../../nc-tokens.js'
import { useNcT } from '../../use-nc-t.js'
import { ScheduleField } from '../ConditionField.js'

const INHERIT = 'inherit'
type AttachmentChoice = NcTargetAttachment | typeof INHERIT

export interface OverrideTarget {
  readonly id: string
  readonly name: string
}

export interface TargetOverridesFieldsProps {
  readonly targets: readonly OverrideTarget[]
  readonly overrides: NcTargetOverrides
  readonly onChange: (next: NcTargetOverrides) => void
}

/** The entry after a change; `undefined` when nothing is overridden any more. */
function nextEntry(
  current: NcTargetOverride | undefined,
  change: Partial<NcTargetOverride>,
): NcTargetOverride | undefined {
  const merged: NcTargetOverride = { ...current, ...change }
  const clean: NcTargetOverride = {
    ...(merged.attachment !== undefined ? { attachment: merged.attachment } : {}),
    ...(merged.schedule !== undefined && merged.schedule.windows.length > 0
      ? { schedule: merged.schedule }
      : {}),
    // The other fields the hub stores for this notifier ride through untouched.
    ...(merged.template !== undefined ? { template: merged.template } : {}),
    ...(merged.priority !== undefined ? { priority: merged.priority } : {}),
    ...(merged.actions !== undefined ? { actions: merged.actions } : {}),
  }
  return Object.keys(clean).length === 0 ? undefined : clean
}

export function TargetOverridesFields({
  targets,
  overrides,
  onChange,
}: TargetOverridesFieldsProps): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  if (targets.length === 0) return null
  const set = (id: string, change: Partial<NcTargetOverride>): void => {
    const entry = nextEntry(overrides[id], change)
    const rest = Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== id))
    onChange(entry === undefined ? rest : { ...rest, [id]: entry })
  }
  return (
    <Section title={t('app.rules.overrides')}>
      <Text
        style={{
          color: colors.foregroundSubtle,
          fontSize: TYPOGRAPHY.size.sm,
          padding: SPACING.lg,
        }}
      >
        {t('app.rules.overridesHintMedia')}
      </Text>
      {targets.map((target) => {
        const entry = overrides[target.id]
        const choices: readonly AttachmentChoice[] = [INHERIT, ...NcTargetAttachmentSchema.options]
        return (
          <View key={target.id}>
            <Text
              style={{
                color: colors.foreground,
                fontSize: TYPOGRAPHY.size.md,
                fontWeight: '600',
                padding: SPACING.lg,
              }}
            >
              {target.name}
            </Text>
            <SelectRow<AttachmentChoice>
              label={t('app.rules.overrideAttachment')}
              value={entry?.attachment ?? INHERIT}
              onChange={(next) =>
                set(target.id, { attachment: next === INHERIT ? undefined : next })
              }
              options={choices.map((choice) => ({
                value: choice,
                label:
                  choice === INHERIT
                    ? t('app.rules.overrideInherit')
                    : t(`app.rules.attachment.${choice}`),
              }))}
              last
            />
            <ScheduleField
              value={entry?.schedule}
              onChange={(next: NcSchedule | undefined) => set(target.id, { schedule: next })}
            />
          </View>
        )
      })}
    </Section>
  )
}
