/**
 * SnoozeTab — the windows that silence notifications: the live ones with their end, the recent ones,
 * and a composer for a personal window (everything, one rule or one camera, for 10 / 30 / 60 minutes).
 * Opening a window is one explicit tap on a duration; ending one is one tap. A global window (when allowed) and a
 * class narrowing are chosen before the tap.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SelectRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  buildSnoozeInput,
  canOfferGlobal,
  classOptions,
  NcConditionCatalogAnswerSchema,
  toggleClass,
  type NcMe,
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
import {
  ActionButton,
  Block,
  Chip,
  BlockSkeleton,
  CardRow,
  Muted,
  Primary,
  ReadWarning,
  SectionRoot,
} from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const NO_INPUT = {}

export function SnoozeTab({
  cameras,
  me,
}: {
  readonly cameras: NcData<readonly NcCamera[]>
  readonly me: NcMe
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const snoozes = useNcAction('nc.listSnoozes', NO_INPUT, NcSnoozesAnswerSchema)
  const rules = useNcAction('nc.listRules', NO_INPUT, NcRulesAnswerSchema)
  const catalog = useNcAction('nc.getConditionCatalog', NO_INPUT, NcConditionCatalogAnswerSchema)
  const send = useNcSend()
  const [global, setGlobal] = useState(false)
  const [classes, setClasses] = useState<readonly string[]>([])
  const [scope, setScope] = useState<NcSnoozeScope>('all')
  const [ruleId, setRuleId] = useState<string | null>(null)
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const title = t('app.sections.snooze')
  if (snoozes.error !== null) {
    return (
      <SectionRoot title={title}>
        <ReadWarning
          title={t('app.snooze.loadFailed')}
          message={snoozes.error}
          onRetry={snoozes.reload}
        />
      </SectionRoot>
    )
  }
  if (snoozes.data === undefined) {
    return (
      <SectionRoot title={title}>
        <BlockSkeleton />
      </SectionRoot>
    )
  }

  const now = Date.now()
  const sorted = sortSnoozes(snoozes.data.snoozes, now)
  const live = sorted.filter((s) => isSnoozeActive(s, now))
  const recent = sorted.filter((s) => !isSnoozeActive(s, now)).slice(0, 5)
  const ruleChoices = (rules.data?.rules ?? []).map((r) => ({ value: r.id, label: r.name }))
  const cameraChoices = cameraOptions(cameras.data ?? [])
  const draftRuleId = ruleId ?? ruleChoices[0]?.value ?? null
  const draftDeviceId = deviceId ?? cameraChoices[0]?.value ?? null

  const chosenRule = rules.data?.rules.find((r) => r.id === draftRuleId)
  const offerGlobal = canOfferGlobal({
    scope,
    ruleAllowsGlobal: chosenRule?.snoozeAllowGlobal === true,
    isAdmin: me.isAdmin === true,
  })
  const classChoices = classOptions(catalog.data?.taxonomy)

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
        global: offerGlobal && global,
        classes,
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
    <SectionRoot title={title} subtitle={t('app.snooze.subtitle', { count: live.length })}>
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
        {offerGlobal ? (
          <Block title={t('app.snooze.globalTitle')}>
            <View style={styles.durations}>
              <Chip
                label={t('app.snooze.global')}
                selected={global}
                // save-discard: a composer choice for one explicit snooze tap, not a stored setting (planning#675)
                onPress={() => setGlobal(!global)}
              />
            </View>
          </Block>
        ) : null}
        {classChoices.length > 0 ? (
          <Block title={t('app.snooze.classesTitle')}>
            <View style={styles.durations}>
              {classChoices.map((c) => (
                <Chip
                  key={c.value}
                  label={c.label}
                  selected={classes.includes(c.value)}
                  // save-discard: a composer choice for one explicit snooze tap, not a stored setting (planning#675)
                  onPress={() => setClasses(toggleClass(classes, c.value))}
                />
              ))}
            </View>
            <Muted text={t('app.snooze.classesHint')} />
          </Block>
        ) : null}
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
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  durations: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
