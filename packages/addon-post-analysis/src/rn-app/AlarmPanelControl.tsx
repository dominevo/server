/**
 * AlarmPanelControl — the panel's arm / Arm anyway / Disarm flow on the Alarm page. What each button does and
 * when it is offered is `form/alarm-panel-model.ts`; this file wires it to the `nc.*` bridge.
 *
 * A refused arm STAYS on screen with what is open and an Arm anyway bound to exactly that refusal; a rejected
 * Arm anyway says why; an arm that excluded open devices names them. One press at a time per side: a second tap
 * while an arm is in flight is dropped. The page reloads the live view whatever the press came to.
 */
import React, { useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { AlarmArmMode } from '@dominevo/types'
import { useAlarmPanelActions } from './alarm-api.js'
import { ActionButton } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import type { NcAlarmArmOutcome, NcAlarmLive, NcAlarmOpenDevice } from './form/alarm-wire.js'
import {
  alarmPanelModel,
  alarmRefusalLine,
  claimFlight,
  type AlarmBypassedView,
  type AlarmExcludedView,
  type AlarmFlight,
} from './form/alarm-panel-model.js'
import type { Translate } from './i18n/index.js'

export interface AlarmPanelControlProps {
  readonly live: NcAlarmLive | null
  /** When `live` was fetched (ms epoch). */
  readonly liveAt: number | null
  /** Re-read the panel and the config: a refused arm still changes what the panel reports. */
  readonly onSettled: () => void
}

interface TimedOutcome {
  readonly outcome: NcAlarmArmOutcome
  readonly at: number
}

function fallbackName(name: string, id: number, t: Translate): string {
  return name !== '' ? name : t('v2.accessories.deviceFallback', { id })
}

function devicesLine(devices: readonly NcAlarmOpenDevice[], t: Translate): string {
  return devices.map((d) => `${fallbackName(d.name, d.deviceId, t)} (${d.state})`).join(', ')
}

function excludedLine(devices: readonly AlarmExcludedView[], t: Translate): string {
  return devices.map((d) => fallbackName(d.name, d.deviceId, t)).join(', ')
}

/** "Back door (2 triggers dropped), Garage" — the count only where something was dropped. */
function bypassedLine(inputs: readonly AlarmBypassedView[], t: Translate): string {
  return inputs
    .map((b) => {
      const name = fallbackName(b.name, b.deviceId, t)
      return b.dropped > 0
        ? t('v2.accessories.alarmBypassedInput', {
            name,
            dropped: t('v2.accessories.alarmBypassedDropped', { count: b.dropped }),
          })
        : name
    })
    .join(', ')
}

export function AlarmPanelControl({ live, liveAt, onSettled }: AlarmPanelControlProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const actions = useAlarmPanelActions()
  const [last, setLast] = useState<TimedOutcome | null>(null)
  const [busy, setBusy] = useState(false)
  const armFlight = useRef<AlarmFlight>({ current: false })
  const disarmFlight = useRef<AlarmFlight>({ current: false })

  const model = alarmPanelModel({
    live,
    liveAt,
    lastOutcome: last?.outcome ?? null,
    lastOutcomeAt: last?.at ?? null,
  })

  const arm = async (run: () => Promise<NcAlarmArmOutcome | null>): Promise<void> => {
    if (!claimFlight(armFlight.current)) return
    setBusy(true)
    const outcome = await run()
    // Stamped on arrival: the live view fetched before it must not overrule it.
    if (outcome !== null) setLast({ outcome, at: Date.now() })
    armFlight.current.current = false
    setBusy(false)
    onSettled()
  }
  const disarm = async (): Promise<void> => {
    if (!claimFlight(disarmFlight.current)) return
    setBusy(true)
    setLast(null)
    await actions.disarm()
    disarmFlight.current.current = false
    setBusy(false)
    onSettled()
  }

  const state = model.state
  const transitional = state === 'arming' || state === 'pending' || state === 'triggered'
  const note = { fontSize: TYPOGRAPHY.size.sm }
  return (
    <View style={styles.column}>
      <View style={styles.cluster}>
        {model.modes.map((mode: AlarmArmMode) => (
          <ActionButton
            key={mode}
            label={t(`v2.accessories.armMode.${mode}`)}
            tone={state === `armed_${mode}` ? 'primary' : 'neutral'}
            disabled={busy || !model.canArm}
            onPress={() => void arm(() => actions.arm(mode))}
          />
        ))}
        <ActionButton
          label={t('v2.accessories.disarm')}
          tone={state === 'disarmed' ? 'neutral' : 'danger'}
          disabled={busy || !model.canDisarm}
          onPress={() => void disarm()}
        />
      </View>
      {state === null ? (
        <Text style={[note, { color: colors.warning }]}>{t('v2.accessories.alarmStateUnknown')}</Text>
      ) : null}
      {transitional ? (
        <Text style={[note, { color: state === 'arming' ? colors.foregroundMuted : colors.danger }]}>
          {t(`v2.accessories.alarmState.${state}`)}
        </Text>
      ) : null}
      {model.excluded.length > 0 ? (
        <Text style={[note, { color: colors.foregroundMuted }]}>
          {t('v2.accessories.alarmExcluded', { devices: excludedLine(model.excluded, t) })}
        </Text>
      ) : null}
      {model.bypassed.length > 0 ? (
        <Text testID="alarm-bypassed" style={[note, { color: colors.warning }]}>
          {t('v2.accessories.alarmBypassed', {
            count: model.bypassed.length,
            inputs: bypassedLine(model.bypassed, t),
          })}
        </Text>
      ) : null}
      {model.refusal === null ? null : (
        <RefusalBlock
          blocking={model.refusal.blocking}
          disabled={busy}
          onArmAnyway={() => {
            const refusal = model.refusal
            if (refusal !== null) void arm(() => actions.armAnyway(refusal.refusalId))
          }}
        />
      )}
      {model.rejected === null ? null : (
        <Text style={[note, { color: colors.danger }]}>
          {t(`v2.accessories.armAnywayRejected.${model.rejected}`)}
        </Text>
      )}
      {model.outsideSchedule ? (
        <Text style={[note, { color: colors.danger }]}>
          {t('v2.accessories.alarmOutsideSchedule')}
        </Text>
      ) : null}
      {actions.error === null ? null : (
        <Text style={[note, { color: colors.danger }]} accessibilityRole="alert">
          {actions.error}
        </Text>
      )}
    </View>
  )
}

function RefusalBlock({
  blocking,
  disabled,
  onArmAnyway,
}: {
  readonly blocking: readonly NcAlarmOpenDevice[]
  readonly disabled: boolean
  readonly onArmAnyway: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const line = alarmRefusalLine(blocking)
  return (
    <View style={[styles.refusal, { borderColor: colors.warning }]}>
      <Text style={{ color: colors.foreground, fontSize: TYPOGRAPHY.size.sm }}>
        {line.kind === 'none'
          ? t('v2.accessories.alarmRefusedNone')
          : t('v2.accessories.alarmRefused', { devices: devicesLine(line.devices, t) })}
      </Text>
      {/* A warning override keeps its word: labelled, never icon-only. */}
      <ActionButton label={t('v2.accessories.armAnyway')} disabled={disabled} onPress={onArmAnyway} />
    </View>
  )
}

const styles = StyleSheet.create({
  column: { gap: SPACING.sm },
  cluster: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  refusal: { borderWidth: 1, borderRadius: RADIUS.lg, padding: SPACING.md, gap: SPACING.sm },
})
