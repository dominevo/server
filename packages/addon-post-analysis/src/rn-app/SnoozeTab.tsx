/**
 * SnoozeTab — the windows that silence notifications: the live ones with their end, the recent ones,
 * and a composer for a personal window (everything, one rule or one camera, for 10 / 30 / 60 minutes).
 * Opening a window is one explicit tap on a duration; ending one is one tap. Global windows and class
 * narrowing are not offered here.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SelectRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  buildSnoozeInput,
  cameraOptions,
  isSnoozeActive,
  isSnoozeComplete,
  NcRulesAnswerSchema,
  NcSnoozeAnswerSchema,
  NcSnoozesAnswerSchema,
  NcSuccessSchema,
  remainingLabel,
  SNOOZE_DURATIONS,
  sortSnoozes,
  type NcCamera,
  type NcSnooze,
  type NcSnoozeScope,
} from './nc-model.js'
import { useNcAction, useNcSend, type NcData } from './nc-api.js'
import { ActionButton, Block, BlockSkeleton, CardRow, Muted, Primary, ReadWarning } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const NO_INPUT = {}

export function SnoozeTab({
  cameras,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const snoozes = useNcAction('nc.listSnoozes', NO_INPUT, NcSnoozesAnswerSchema)
  const rules = useNcAction('nc.listRules', NO_INPUT, NcRulesAnswerSchema)
  const send = useNcSend()
  const [scope, setScope] = useState<NcSnoozeScope>('all')
  const [ruleId, setRuleId] = useState<string | null>(null)
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  if (snoozes.error !== null) {
    return (
      <ReadWarning
        title={t('app.snooze.loadFailed')}
        message={snoozes.error}
        onRetry={snoozes.reload}
      />
    )
  }
  if (snoozes.data === undefined) return <BlockSkeleton />

  const now = Date.now()
  const sorted = sortSnoozes(snoozes.data.snoozes, now)
  const live = sorted.filter((s) => isSnoozeActive(s, now))
  const recent = sorted.filter((s) => !isSnoozeActive(s, now)).slice(0, 5)
  const ruleChoices = (rules.data?.rules ?? []).map((r) => ({ value: r.id, label: r.name }))
  const cameraChoices = cameraOptions(cameras.data ?? [])
  const draftRuleId = ruleId ?? ruleChoices[0]?.value ?? null
  const draftDeviceId = deviceId ?? cameraChoices[0]?.value ?? null

  const nameOf = (s: NcSnooze): string =>
    rules.data?.rules.find((r) => r.id === s.ruleId)?.name ??
    cameraChoices.find((c) => c.value === s.deviceId)?.label ??
    t(`app.snooze.scope.${s.scope}`)

  // One explicit tap opens or ends a window: a one-shot action, not a settings edit.
  const open = async (durationMinutes: number): Promise<void> => {
    setBusy(true)
    try {
      const input = buildSnoozeInput({
        scope,
        ruleId: draftRuleId,
        deviceId: draftDeviceId,
        durationMinutes,
      })
      if ((await send('nc.createSnooze', input, NcSnoozeAnswerSchema)) !== null) snoozes.reload()
    } finally {
      setBusy(false)
    }
  }
  const end = async (snooze: NcSnooze): Promise<void> => {
    if ((await send('nc.cancelSnooze', { snoozeId: snooze.id }, NcSuccessSchema)) !== null)
      snoozes.reload()
  }
  const canOpen =
    !busy &&
    isSnoozeComplete({ scope, ruleId: draftRuleId, deviceId: draftDeviceId, durationMinutes: 10 })

  const row = (s: NcSnooze, first: boolean, active: boolean): React.JSX.Element => {
    const left = remainingLabel(s, now)
    return (
      <CardRow key={s.id} first={first}>
        <View style={styles.grow}>
          <Primary text={nameOf(s)} />
          <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>
            {t('app.snooze.endsIn', { label: t(left.key, left.vars) })}
          </Text>
        </View>
        {active ? (
          <ActionButton label={t('app.snooze.endNow')} onPress={() => void end(s)} />
        ) : null}
      </CardRow>
    )
  }

  return (
    <View style={styles.stack}>
      <Block title={t('app.snooze.active')}>
        {live.length === 0 ? (
          <CardRow first>
            <Muted text={t('app.snooze.activeNone')} />
          </CardRow>
        ) : (
          live.map((s, i) => row(s, i === 0, true))
        )}
      </Block>
      {recent.length === 0 ? null : (
        <Block title={t('app.snooze.past')}>{recent.map((s, i) => row(s, i === 0, false))}</Block>
      )}
      <Block title={t('app.snooze.openTitle')}>
        <SelectRow<NcSnoozeScope>
          label={t('app.snooze.scopeLabel')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: t('app.snooze.scope.all') },
            { value: 'rule', label: t('app.snooze.scope.rule') },
            { value: 'device', label: t('app.snooze.scope.device') },
          ]}
          last={scope === 'all'}
        />
        {scope === 'rule' && ruleChoices.length > 0 ? (
          <SelectRow<string>
            label={t('app.snooze.chooseRule')}
            value={draftRuleId ?? ''}
            onChange={setRuleId}
            options={ruleChoices}
            last
          />
        ) : null}
        {scope === 'device' && cameraChoices.length > 0 ? (
          <SelectRow<number>
            label={t('app.snooze.chooseCamera')}
            value={draftDeviceId ?? 0}
            onChange={setDeviceId}
            options={cameraChoices}
            last
          />
        ) : null}
      </Block>
      <View style={styles.durations}>
        {SNOOZE_DURATIONS.map((d) => (
          <ActionButton
            key={d.minutes}
            label={t(d.labelKey)}
            tone="primary"
            disabled={!canOpen}
            onPress={() => void open(d.minutes)}
          />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  durations: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
