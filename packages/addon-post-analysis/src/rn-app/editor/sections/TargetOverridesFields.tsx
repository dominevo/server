/**
 * TargetOverridesFields — what ONE of the person's notifiers does differently for this rule: the picture
 * it receives and its own active hours. A draft edit only (the whole `targetOverrides` map is written on
 * Save); an emptied entry is removed so the notifier follows the rule again.
 */
import React from 'react'
import { Text, View } from 'react-native'
import { SelectRow, Section, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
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
import type { DebugToolsOffer } from './debug-tools-offer.js'
import { nextTargetOverrideEntry } from './target-override-entry.js'

const INHERIT = 'inherit'
type AttachmentChoice = NcTargetAttachment | typeof INHERIT

export interface OverrideTarget {
  readonly id: string
  readonly name: string
  /** The debug-tools switch this notifier gets; absent = the hub would not honour it here. */
  readonly debugTools?: DebugToolsOffer
}

export interface TargetOverridesFieldsProps {
  readonly targets: readonly OverrideTarget[]
  readonly overrides: NcTargetOverrides
  readonly onChange: (next: NcTargetOverrides) => void
}

const DEBUG_TOOLS_TEXT: Readonly<Record<DebugToolsOffer, string>> = {
  app: 'app.rules.overrideDebugToolsApp',
  group: 'app.rules.overrideDebugToolsGroup',
  other: 'app.rules.overrideDebugToolsOther',
}

/** What the switch does for this notifier; the precedence sentence only once it is on. */
function debugToolsDescription(
  t: (key: string) => string,
  offer: DebugToolsOffer,
  on: boolean,
): string {
  const what = t(DEBUG_TOOLS_TEXT[offer])
  return on ? `${what} ${t('app.rules.overrideDebugToolsPrecedence')}` : what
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
    const entry = nextTargetOverrideEntry(overrides[id], change)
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
              last={target.debugTools === undefined}
            />
            {target.debugTools !== undefined ? (
              <ToggleRow
                label={t('app.rules.overrideDebugTools')}
                description={debugToolsDescription(t, target.debugTools, entry?.debugTools === true)}
                value={entry?.debugTools === true}
                onValueChange={(next) => set(target.id, { debugTools: next ? true : undefined })}
                last
              />
            ) : null}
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
