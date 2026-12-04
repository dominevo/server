/**
 * RuleExtrasSections — the editor sections after the cameras, classes and notifiers, in the viewer's order:
 * Notification (priority, picture, texts, snooze buttons) then Advanced (cooldown, active hours). They edit
 * the draft only; nothing is sent until Save. The model is `nc-rule-extras`.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { SelectRow, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  addWindow,
  clockToMinute,
  COOLDOWN_CHOICES,
  minuteToClock,
  NC_MEDIA_IMAGES,
  NC_PRIORITIES,
  removeWindow,
  setWindow,
  SNOOZE_BUTTON_CHOICES,
  toggleDay,
  toggleSnoozeMinute,
  type NcMediaImage,
  type NcScheduleWindow,
  type NcThrottleScope,
  type RuleExtras,
} from './nc-rule-extras.js'
import { ActionButton, Block, CardRow, Chip, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import type { Translate } from './i18n/index.js'
import { useNcT } from './use-nc-t.js'

const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 0]
const NO_IMAGE = 'default'

export function RuleExtrasSections({
  extras,
  onChange,
}: {
  readonly extras: RuleExtras
  readonly onChange: (next: RuleExtras) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const set = (patch: Partial<RuleExtras>): void => onChange({ ...extras, ...patch })
  const inputStyle = [
    styles.input,
    { color: colors.foreground, backgroundColor: colors.background, borderColor: colors.border },
  ]
  const cooldowns = COOLDOWN_CHOICES.includes(extras.cooldownSec)
    ? COOLDOWN_CHOICES
    : [...COOLDOWN_CHOICES, extras.cooldownSec].sort((a, b) => a - b)
  const snoozeChoices = SNOOZE_BUTTON_CHOICES.concat(
    extras.snoozeOptions.filter((m) => !SNOOZE_BUTTON_CHOICES.includes(m)),
  ).sort((a, b) => a - b)

  return (
    <>
      <Block title={t('app.rules.sectionNotification')}>
        <SelectRow<number>
          label={t('app.rules.priority')}
          value={extras.priority}
          onChange={(priority) => set({ priority })}
          options={NC_PRIORITIES.map((p) => ({ value: p, label: t(`app.rules.priority.${p}`) }))}
          last
        />
        <SelectRow<string>
          label={t('app.rules.picture')}
          value={extras.image ?? NO_IMAGE}
          onChange={(v) => set({ image: v === NO_IMAGE ? undefined : toImage(v) })}
          options={[
            { value: NO_IMAGE, label: t('app.rules.picture.default') },
            ...NC_MEDIA_IMAGES.map((i) => ({ value: i, label: t(`app.rules.picture.${i}`) })),
          ]}
          last
        />
        <ToggleRow
          label={t('app.rules.gif')}
          value={extras.gif}
          onValueChange={(gif) => set({ gif })}
          last
        />
        <ToggleRow
          label={t('app.rules.path')}
          value={extras.showSubjectPath}
          onValueChange={(showSubjectPath) => set({ showSubjectPath })}
          last
        />
      </Block>

      <Block title={t('app.rules.templates')}>
        <CardRow first>
          <TextInput
            style={inputStyle}
            value={extras.title}
            onChangeText={(title) => set({ title })}
            accessibilityLabel={t('app.rules.templateTitle')}
            placeholder={t('app.rules.templateTitle')}
            placeholderTextColor={colors.foregroundSubtle}
            autoCorrect={false}
          />
        </CardRow>
        <CardRow>
          <TextInput
            style={inputStyle}
            value={extras.body}
            onChangeText={(body) => set({ body })}
            accessibilityLabel={t('app.rules.templateBody')}
            placeholder={t('app.rules.templateBody')}
            placeholderTextColor={colors.foregroundSubtle}
            autoCorrect={false}
          />
        </CardRow>
        <CardRow>
          <Muted text={t('app.rules.templateHint')} />
        </CardRow>
      </Block>

      <Block title={t('app.rules.snoozeButtons')}>
        <CardRow first>
          <View style={styles.chips}>
            {snoozeChoices.map((m) => (
              <Chip
                key={m}
                label={t('app.snooze.minutes', { minutes: m })}
                selected={extras.snoozeOptions.includes(m)}
                onPress={() => set({ snoozeOptions: toggleSnoozeMinute(extras.snoozeOptions, m) })}
              />
            ))}
          </View>
        </CardRow>
        <CardRow>
          <Muted text={t('app.rules.snoozeButtonsHint')} />
        </CardRow>
        <ToggleRow
          label={t('app.rules.snoozeAllowGlobal')}
          value={extras.snoozeAllowGlobal}
          onValueChange={(snoozeAllowGlobal) => set({ snoozeAllowGlobal })}
          last
        />
      </Block>

      <Block title={t('app.rules.sectionAdvanced')}>
        <SelectRow<number>
          label={t('app.rules.cooldown')}
          value={extras.cooldownSec}
          onChange={(cooldownSec) => set({ cooldownSec })}
          options={cooldowns.map((s) => ({ value: s, label: cooldownLabel(s, t) }))}
          last
        />
        <SelectRow<NcThrottleScope>
          label={t('app.rules.cooldownScope')}
          value={extras.scope}
          onChange={(scope) => set({ scope })}
          options={[
            { value: 'rule-device', label: t('app.rules.scope.rule-device') },
            { value: 'rule', label: t('app.rules.scope.rule') },
          ]}
          last
        />
      </Block>

      <Block title={t('app.rules.activeHours')}>
        {extras.schedule === undefined ? (
          <CardRow first>
            <Muted text={t('app.rules.alwaysActive')} />
          </CardRow>
        ) : (
          extras.schedule.windows.map((w, i) => (
            <CardRow key={i} first={i === 0}>
              <WindowEditor
                window={w}
                onChange={(next) => set({ schedule: setWindow(extras.schedule, i, next) })}
                onRemove={() => set({ schedule: removeWindow(extras.schedule, i) })}
              />
            </CardRow>
          ))
        )}
        <CardRow>
          <ActionButton
            label={t('app.rules.addWindow')}
            onPress={() => set({ schedule: addWindow(extras.schedule) })}
          />
        </CardRow>
        {extras.schedule !== undefined ? (
          <ToggleRow
            label={t('app.rules.invert')}
            value={extras.schedule.invert === true}
            onValueChange={(invert) =>
              set({
                schedule: { ...extras.schedule, windows: extras.schedule?.windows ?? [], invert },
              })
            }
            last
          />
        ) : null}
      </Block>
    </>
  )
}

function WindowEditor({
  window,
  onChange,
  onRemove,
}: {
  readonly window: NcScheduleWindow
  readonly onChange: (next: NcScheduleWindow) => void
  readonly onRemove: () => void
}): React.JSX.Element {
  const t = useNcT()
  return (
    <View style={styles.window}>
      <View style={styles.chips}>
        {WEEKDAYS.map((d) => (
          <Chip
            key={d}
            label={t(`app.rules.day.${d}`)}
            selected={window.days.includes(d)}
            onPress={() => onChange(toggleDay(window, d))}
          />
        ))}
      </View>
      <View style={styles.chips}>
        <ClockField
          minute={window.startMinute}
          onMinute={(startMinute) => onChange({ ...window, startMinute })}
        />
        <DashText />
        <ClockField
          minute={window.endMinute}
          onMinute={(endMinute) => onChange({ ...window, endMinute })}
        />
        <ActionButton label={t('app.rules.delete')} tone="danger" onPress={onRemove} />
      </View>
    </View>
  )
}

function DashText(): React.JSX.Element {
  const { colors } = useKitTheme()
  return <Text style={[styles.dash, { color: colors.foregroundMuted }]}>-</Text>
}

/** A clock time typed as HH:MM; only a valid time reaches the draft, a half-typed one stays in the field. */
function ClockField({
  minute,
  onMinute,
}: {
  readonly minute: number
  readonly onMinute: (minute: number) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [text, setText] = useState(minuteToClock(minute))
  return (
    <TextInput
      style={[
        styles.clock,
        {
          color: colors.foreground,
          backgroundColor: colors.background,
          borderColor: clockToMinute(text) === null ? colors.dangerFill : colors.border,
        },
      ]}
      value={text}
      onChangeText={(next) => {
        setText(next)
        const parsed = clockToMinute(next)
        if (parsed !== null) onMinute(parsed)
      }}
      accessibilityLabel={t('app.rules.clock')}
      placeholder={t('app.rules.clockPlaceholder')}
      placeholderTextColor={colors.foregroundSubtle}
      autoCorrect={false}
    />
  )
}

function toImage(value: string): NcMediaImage | undefined {
  return NC_MEDIA_IMAGES.find((i) => i === value)
}

function cooldownLabel(seconds: number, t: Translate): string {
  if (seconds === 0) return t('app.rules.cooldown.none')
  if (seconds < 60) return t('app.rules.cooldown.seconds', { n: seconds })
  if (seconds < 3600) return t('app.snooze.minutes', { minutes: Math.round(seconds / 60) })
  return t('app.snooze.hours', { hours: Math.round(seconds / 3600) })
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
  clock: {
    width: 84,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.md },
  window: { flex: 1, gap: SPACING.md },
  dash: { fontSize: TYPOGRAPHY.size.lg },
})
