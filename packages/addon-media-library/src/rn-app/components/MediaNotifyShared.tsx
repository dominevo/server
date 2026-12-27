/**
 * MediaNotifyShared — the hour of the summaries and where the notifications go, asked once for all of
 * them. When they hold different ones it says so, and nothing is made equal until the person picks here.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  Icon,
  Row,
  Section,
  Selector,
  useKitTheme,
  useRuleTargetsText,
  type RuleTargetsText,
} from '@dominevo/viewer-kit'
import { hoursOf, sameIds } from '../media-notify-model.js'
import { phoneGroups } from '../media-notify-phones.js'
import { clockOf, hourChoices } from '../media-notify-times.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaNotify } from '../use-media-notify.js'
import { useMediaT } from '../use-media-t.js'

export interface MediaNotifySharedProps {
  readonly notify: MediaNotify
}

/** The tab is drawn only on a viewer that has it. */
const readTargetsText = (): RuleTargetsText => {
  if (useRuleTargetsText === undefined) throw new Error('the viewer kit has no useRuleTargetsText')
  return useRuleTargetsText()
}

export function MediaNotifyShared({ notify }: MediaNotifySharedProps): React.JSX.Element {
  return (
    // save-discard: the person's own hour and phones, saved at once like the switches above
    <Section testID="media-notify-shared">
      {notify.hour.kind === 'none' ? null : <HourRow notify={notify} />}
      <PhonesRow notify={notify} />
    </Section>
  )
}

function HourRow({ notify }: MediaNotifySharedProps): React.JSX.Element | null {
  const t = useMediaT()
  const [open, setOpen] = useState(false)
  const { hour, rows, setHour } = notify
  if (Row === undefined || Selector === undefined) return null
  const minute = hour.kind === 'same' ? hour.minute : null
  const each = hoursOf(rows)
    .map((entry) => `${entry.label} ${clockOf(entry.minute)}`)
    .join(' · ')
  return (
    <>
      <Row
        label={t('media.notify.hour')}
        {...(minute === null ? { description: each } : {})}
        right={<ChoiceValue text={minute === null ? t('media.notify.differ') : clockOf(minute)} />}
        onPress={() => setOpen(true)}
        testID="media-notify-hour"
      />
      <Selector
        kind="single"
        trigger="none"
        label={t('media.notify.hour')}
        options={hourChoices(minute).map((value) => ({
          value: String(value),
          label: clockOf(value),
        }))}
        value={minute === null ? null : String(minute)}
        onChange={(value) => {
          const picked = Number(value)
          if (picked !== minute) setHour(picked)
        }}
        searchable={false}
        open={open}
        onOpenChange={setOpen}
        testID="media-notify-hour-list"
      />
    </>
  )
}

function usePhonesText({ phones, phonesStatus, own, targetOptions }: MediaNotify): string {
  const t = useMediaT()
  const textOf = readTargetsText()
  // Whose phones they are is part of the words: not said before it is known.
  if (phonesStatus === 'pending') return '…'
  if (phones.kind === 'mixed') return t('media.notify.differ')
  if (phones.kind === 'unread') return t('media.notify.phonesUnknown')
  if (phones.ids.length === 0) return t('media.notify.noPhone')
  if (own !== null && sameIds(own, phones.ids)) return t('media.notify.allPhones')
  return textOf({ kind: 'ids', ids: phones.ids }, targetOptions, true).text
}

function PhonesRow({ notify }: MediaNotifySharedProps): React.JSX.Element | null {
  const t = useMediaT()
  const text = usePhonesText(notify)
  const [open, setOpen] = useState(false)
  /** The ticks while the list is open; `null` until one was touched. Saved once, when it closes. */
  const [ticks, setTicks] = useState<readonly string[] | null>(null)
  const { phones, phonesStatus, targetOptions, mine, own, setPhones } = notify
  if (Row === undefined || Selector === undefined) return null
  const chosen = 'ids' in phones ? phones.ids : []
  const groups =
    targetOptions === null || mine === null
      ? []
      : phoneGroups(targetOptions, mine, chosen, {
          mine: t('media.notify.myPhones'),
          others: t('media.notify.otherPlaces'),
          off: t('media.notify.phoneOff'),
        })
  const hasNone = phonesStatus === 'ready' && groups.length === 0
  const isDisabled = phonesStatus !== 'ready' || hasNone
  const close = (): void => {
    if (ticks !== null && !sameIds(ticks, chosen)) {
      const offered = new Set(groups.flatMap(({ options }) => options.map(({ value }) => value)))
      setPhones({ ids: ticks.filter((id) => offered.has(id)), offered })
    }
    setTicks(null)
  }
  const isMissingSome = phonesStatus === 'ready' && own === null
  const description =
    isMissingSome && (hasNone || phones.kind === 'unread')
      ? t('media.notify.phonesMissing')
      : hasNone
        ? t('media.notify.noPhoneHere')
        : phones.kind === 'mixed'
          ? t('media.notify.phonesDiffer')
          : undefined
  return (
    <>
      <Row
        label={t('media.notify.where')}
        {...(description === undefined ? {} : { description })}
        right={<ChoiceValue text={text} disabled={isDisabled} />}
        onPress={() => setOpen(true)}
        disabled={isDisabled}
        last
        testID="media-notify-where"
      />
      <Selector
        kind="multi"
        emptyMeans="none"
        trigger="none"
        label={t('media.notify.where')}
        groups={groups}
        value={ticks ?? chosen}
        onChange={setTicks}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) close()
        }}
        testID="media-notify-where-list"
      />
    </>
  )
}

interface ChoiceValueProps {
  readonly text: string
  readonly disabled?: boolean
}

/** The value of a row that opens a list, as the kit's own select row draws it. */
function ChoiceValue({ text, disabled = false }: ChoiceValueProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.choice}>
      <Text
        style={[styles.value, { color: disabled ? colors.foregroundMuted : colors.primary }]}
        numberOfLines={1}
      >
        {text}
      </Text>
      <Icon name="chevrons-up-down" size={CHEVRON_SIZE} color={colors.foregroundSubtle} />
    </View>
  )
}

const CHEVRON_SIZE = 16
const VALUE_MAX_WIDTH = 200

const styles = StyleSheet.create({
  choice: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  value: {
    maxWidth: VALUE_MAX_WIDTH,
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
})
