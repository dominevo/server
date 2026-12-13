/**
 * RuleFormFields — the four presentational pieces every notification-rule editor
 * on this app is built from.
 *
 * They were private to `RuleEditorScreen` while there was one editor. There are
 * now THREE (detection/occupancy/sound rules, scheduled timelapses, multi-camera
 * digests) and they are three genuinely different forms over three different
 * stores — but the operator's complaint that started all of this was that the
 * surfaces did not look like each other, so a second hand-rolled target picker
 * or a second labelled text box is the exact failure being fixed, one level
 * down.
 *
 * Deliberately DUMB: no data fetching, no form model, no i18n decisions beyond
 * the two fixed strings the target picker owns. Everything that decides
 * anything lives in the pure `*-form.ts` modules beside this file.
 */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { BUCKET_TARGET_KIND } from '@dominevo/types/client'
import React from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'
import type { Target } from '../form/nc-wire.js'
import { useNcT } from '../use-nc-t.js'
import type { UnlistedTargetNote } from '../form/target-ownership.js'
import { saveBlockKey, type SaveBlockReason, type TargetsReadState } from '../form/save-gate.js'

import { RADIUS, SPACING } from '../nc-tokens.js'

/** One selectable delivery target — id plus the name the operator gave it. */
export interface RuleTargetOption {
  readonly id: string
  readonly name: string
  /** A notification bucket's glyph, drawn before its name. */
  readonly glyph?: string
  /** An audience or a group (a bucket target): listed under "Recipients", before the person's own devices. */
  readonly recipient?: boolean
}

/** A target as the picker lists it: a bucket carries its glyph. */
export function targetOptionOf(tgt: Target): RuleTargetOption {
  const glyph = tgt.kind === BUCKET_TARGET_KIND ? tgt.config['glyph'] : undefined
  const recipient = tgt.kind === BUCKET_TARGET_KIND
  const base = recipient
    ? { id: tgt.id, name: tgt.name, recipient }
    : { id: tgt.id, name: tgt.name }
  return typeof glyph === 'string' ? { ...base, glyph } : base
}

/** Recipients (audiences, groups) first, then the person's own devices; each side keeps its order. */
export function recipientsFirst(targets: readonly RuleTargetOption[]): readonly RuleTargetOption[] {
  return [
    ...targets.filter((tgt) => tgt.recipient === true),
    ...targets.filter((tgt) => tgt.recipient !== true),
  ]
}

/** The heading drawn above row `index`: only when the list holds recipients, and only where a side begins. */
export function headingBefore(
  ordered: readonly RuleTargetOption[],
  index: number,
): 'v2.nc.rules.editor.recipients' | 'v2.nc.rules.editor.myDevices' | null {
  const row = ordered[index]
  if (row === undefined || !ordered.some((tgt) => tgt.recipient === true)) return null
  const recipient = row.recipient === true
  if (index === 0)
    return recipient ? 'v2.nc.rules.editor.recipients' : 'v2.nc.rules.editor.myDevices'
  const before = ordered[index - 1]
  return before !== undefined && (before.recipient === true) !== recipient
    ? 'v2.nc.rules.editor.myDevices'
    : null
}

export interface TargetPickerProps {
  readonly targets: readonly RuleTargetOption[]
  /**
   * How far the caller's own list has got (`targetsReadState`). Only an
   * ANSWERED list may say "you have none": a pending one spins, a failed one
   * says it failed (D315) — `isLoading` alone is false while disconnected.
   */
  readonly readState: TargetsReadState
  /** The list loaded without its notification buckets: said above the list, which still holds the own notifiers. */
  readonly bucketsUnavailable?: boolean
  readonly selected: readonly string[]
  readonly invalid: boolean
  readonly onToggle: (id: string) => void
  /**
   * Stored targets NOT in the caller's list (`target-ownership.ts`): not
   * listed, because they are not his to pick, but SAID — kept on an admin's
   * save, removed on anyone else's. `undefined` = nothing to say, or not known.
   */
  readonly unlisted?: UnlistedTargetNote
}

/**
 * Multiselect over the caller's OWN targets. Every personal rule must pick ≥1.
 *
 * The list is the caller's own by construction — the screen feeds it
 * `useNcTargets()` — which is what makes the form's ownership filter a tidy-up
 * rather than the enforcement. The server refuses a target the caller does not
 * own, and it is the authority.
 */
export function TargetPicker({
  targets,
  readState,
  bucketsUnavailable = false,
  selected,
  invalid,
  onToggle,
  unlisted,
}: TargetPickerProps) {
  const t = useNcT()
  const { colors } = useKitTheme()
  const foreignNote =
    unlisted !== undefined ? (
      <Text
        style={{
          color: colors.foregroundSubtle,
          fontSize: 12,
          lineHeight: 17,
          padding: SPACING.xl,
        }}
      >
        {t(
          unlisted.fate === 'kept'
            ? 'v2.nc.rules.editor.unlistedTargetsKept'
            : 'v2.nc.rules.editor.unlistedTargetsRemoved',
          { count: unlisted.count },
        )}
      </Text>
    ) : null

  if (readState === 'failed') {
    return (
      <Text style={{ color: colors.danger, fontSize: 13, padding: SPACING.xl }}>
        {t('v2.nc.rules.editor.targetsUnavailable')}
      </Text>
    )
  }
  if (readState === 'pending') {
    return (
      <View style={{ padding: SPACING.xl, alignItems: 'center' }}>
        <ActivityIndicator size="small" color={colors.foregroundSubtle} />
      </View>
    )
  }
  const bucketsNote = bucketsUnavailable ? (
    <Text style={{ color: colors.danger, fontSize: 12, padding: SPACING.xl }}>
      {t('v2.nc.rules.editor.bucketsUnavailable')}
    </Text>
  ) : null
  const ordered = recipientsFirst(targets)
  if (targets.length === 0) {
    return (
      <View>
        {bucketsNote}
        <Text style={{ color: colors.foregroundSubtle, fontSize: 13, padding: SPACING.xl }}>
          {t('v2.nc.rules.editor.noTargets')}
        </Text>
        {foreignNote}
      </View>
    )
  }
  return (
    <View>
      {bucketsNote}
      {invalid ? (
        <Text
          style={{
            color: colors.danger,
            fontSize: 12,
            paddingHorizontal: SPACING.xl,
            paddingTop: SPACING.md,
          }}
        >
          {t('v2.nc.rules.editor.pickTarget')}
        </Text>
      ) : null}
      {ordered.map((tgt, index) => {
        const on = selected.includes(tgt.id)
        const heading = headingBefore(ordered, index)
        return (
          <React.Fragment key={tgt.id}>
            {heading === null ? null : (
              <Text
                style={{
                  color: colors.foregroundSubtle,
                  fontSize: 12,
                  fontWeight: '600',
                  paddingHorizontal: SPACING.xl,
                  paddingTop: SPACING.lg,
                }}
              >
                {t(heading)}
              </Text>
            )}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => onToggle(tgt.id)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACING.md,
                paddingHorizontal: SPACING.xl,
                paddingVertical: SPACING.lg,
                borderBottomWidth: index === ordered.length - 1 ? 0 : 1,
                borderBottomColor: colors.borderSubtle,
              }}
            >
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: RADIUS.sm,
                  borderWidth: 1.5,
                  borderColor: on ? colors.primary : colors.border,
                  backgroundColor: on ? colors.primary : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {on ? (
                  <Text
                    style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: '700' }}
                  >
                    ✓
                  </Text>
                ) : null}
              </View>
              {tgt.glyph !== undefined ? (
                <Icon name={tgt.glyph} size={16} color={colors.foregroundMuted} />
              ) : null}
              <Text style={{ flex: 1, color: colors.foreground, fontSize: 15 }} numberOfLines={1}>
                {tgt.name}
              </Text>
            </Pressable>
          </React.Fragment>
        )
      })}
      {foreignNote}
    </View>
  )
}

export interface LabeledInputProps {
  readonly label: string
  readonly value: string
  readonly onChangeText: (next: string) => void
  readonly placeholder?: string
  readonly invalid?: boolean
  readonly multiline?: boolean
  readonly last?: boolean
  /** A muted line under the label (what the value means, its unit and range). */
  readonly description?: string
  /** Test id of the text box. */
  readonly testID?: string
  /** A number pad instead of the full keyboard. */
  readonly numeric?: boolean
  /** False renders the box read-only (a form being saved). Default true. */
  readonly editable?: boolean
  readonly onBlur?: () => void
  /** The keyboard's action key (a number pad has none on iOS, so a field that is committed per keystroke leaves it alone). */
  readonly returnKeyType?: 'done' | 'next' | 'go' | 'search' | 'send'
  /** Under the box: a hint, or the source of an inherited value and its way out. */
  readonly footer?: React.ReactNode
}

/** A labelled text box inside a `Section`. `last` drops the hairline rule. */
export function LabeledInput({
  label,
  value,
  onChangeText,
  placeholder,
  invalid = false,
  multiline = false,
  last = false,
  description,
  testID,
  numeric = false,
  editable = true,
  onBlur,
  returnKeyType,
  footer,
}: LabeledInputProps) {
  const { colors } = useKitTheme()
  return (
    <View
      style={{
        gap: SPACING.sm,
        paddingHorizontal: SPACING.xl,
        paddingVertical: SPACING.lg,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.borderSubtle,
      }}
    >
      <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: '500' }}>{label}</Text>
      {description ? (
        <Text style={{ color: colors.foregroundSubtle, fontSize: 12, lineHeight: 16 }}>
          {description}
        </Text>
      ) : null}
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        onBlur={onBlur}
        returnKeyType={returnKeyType}
        editable={editable}
        keyboardType={numeric ? 'number-pad' : 'default'}
        placeholder={placeholder}
        placeholderTextColor={colors.foregroundSubtle}
        multiline={multiline}
        autoCapitalize="sentences"
        style={{
          color: colors.foreground,
          backgroundColor: colors.background,
          borderColor: invalid ? colors.danger : colors.border,
          borderWidth: 1,
          borderRadius: RADIUS.md,
          paddingHorizontal: SPACING.lg,
          paddingVertical: SPACING.md,
          fontSize: 15,
          minHeight: multiline ? 72 : undefined,
          textAlignVertical: multiline ? 'top' : 'center',
        }}
      />
      {footer}
    </View>
  )
}

/**
 * A server refusal, VERBATIM.
 *
 * The hub is the validation authority and its messages name the thing that is
 * wrong ("camera 102: recording is not enabled — a timelapse renders recorded
 * footage…"). Rewording them into a generic "couldn't save" is how an operator
 * ends up unable to act on a refusal that told them exactly what to do.
 */
export function RuleErrorBanner({ message }: { readonly message: string }) {
  const { colors } = useKitTheme()
  return (
    <View
      style={{
        backgroundColor: colors.dangerFill,
        borderColor: colors.danger,
        borderWidth: 1,
        borderRadius: RADIUS.md,
        paddingHorizontal: SPACING.lg,
        paddingVertical: SPACING.md,
      }}
    >
      <Text style={{ color: colors.danger, fontSize: 13, lineHeight: 18 }}>{message}</Text>
    </View>
  )
}

/**
 * Why Save is disabled (`save-gate.ts`). A FAILED read is a banner — it will
 * not fix itself; a pending one is a quiet line that goes away on its own.
 */
export function SaveBlockedNotice({ reason }: { readonly reason: SaveBlockReason | undefined }) {
  const t = useNcT()
  const { colors } = useKitTheme()
  if (reason === undefined) return null
  if (reason === 'role-unknown' || reason === 'targets-failed') {
    return <RuleErrorBanner message={t(saveBlockKey(reason))} />
  }
  return (
    <Text
      style={{
        color: colors.foregroundSubtle,
        fontSize: 12,
        lineHeight: 17,
        paddingHorizontal: SPACING.xs,
      }}
    >
      {t(saveBlockKey(reason))}
    </Text>
  )
}
