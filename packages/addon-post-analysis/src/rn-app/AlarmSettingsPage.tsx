/**
 * AlarmSettingsPage — Settings › Alarm (admin only): the panel now, what each mode covers and which of its
 * openings may be open, and the three durations. The viewer's alarm screen, in the app's own frame.
 *
 * States, never a blank form: role pending → skeleton; unknown → say so, retry; not an admin → the hub's
 * answer (every `nc.*Alarm*` action is admin-only, so none is asked); config pending → skeleton; failed → the
 * error, retry; no panel → a statement.
 *
 * The form is a draft of CHANGES (typed delays) laid over the hub's LATEST answer, re-read at Save
 * (`useFetchFreshAlarmConfig`), never the cache: `planAlarmSave` sends only the fields that then differ, says
 * when another admin changed the lists meanwhile, and sends nothing for a page that is gone. The answer must
 * carry what was sent (`alarmPatchLanded`) or the draft stays, said. A per-opening switch is not part of the
 * draft (`useAlarmSwitch`). Leaving over an unsaved draft asks first (`leaveNeedsConfirm`).
 */
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { SegmentedTabs, useConfirm } from '@dominevo/viewer-kit'
import { alarmPatchLanded } from '@dominevo/types/client'
import type { AlarmArmMode, NcAlarmSettings } from '@dominevo/types'
import {
  useAlarmAreas,
  useAlarmConfig,
  useAlarmSensors,
  useAlarmStatus,
  useAlarmSwitch,
  useDeviceFactsByIds,
  useFetchFreshAlarmConfig,
  useHouseholdOpenings,
  useSetAlarmConfig,
  type AlarmSwitchNotice,
} from './alarm-api.js'
import { AlarmNote, RetryNote, SensorsFailedNote } from './AlarmNotes.js'
import {
  DelaysSection,
  ModeCard,
  StateSection,
  labelText,
  type AlarmNameOf,
  type AlarmReadState,
} from './AlarmSettingsSections.js'
import {
  ActionButton,
  BlockSkeleton,
  NcBackContext,
  NcTabGuardContext,
  NcTabsContext,
} from './NcUi.js'
import { useNcMe } from './nc-api.js'
import { draftGuard, useTabGuard } from './nc-tab-guard.js'
import { PushedFrame } from './PushedFrame.js'
import { useAdminVerdict } from './editor/editor-data.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { deviceListStateOf, resolveSelectedDevices } from './form/device-selection.js'
import type { PickerDevice } from './form/device-picker-model.js'
import { NC_ALARM_FAST_POLL_MS, ncAlarmPollMs, type NcAlarmConfig } from './form/alarm-wire.js'
import {
  alarmSensorRows,
  alarmSensorsHubTooOld,
  type AlarmSensorRow,
  type AlarmSensorsRead,
} from './form/alarm-sensor-table-model.js'
import {
  alarmCoverageIds,
  alarmDeviceLabel,
  alarmMembershipLists,
  blockingFor,
  commitDelay,
  commitModeDelay,
  alarmFooterState,
  effectiveAlarmSettings,
  EMPTY_ALARM_EDITS,
  modeDelayView,
  nonBlockingFor,
  nonBlockingOptions,
  alarmSettingsPatch,
  secureOnArmOffFor,
  setModeDelayDefault,
  typeDelay,
  typeModeDelay,
  type AlarmSettingsEdits,
} from './form/alarm-settings-model.js'
import { changedWhileEditing, leaveNeedsConfirm, planAlarmSave } from './form/alarm-reads.js'

const NO_IDS: readonly number[] = []

function readStateOf(read: {
  readonly data: unknown
  readonly error: string | null
}): AlarmReadState {
  if (read.data !== undefined) return 'answered'
  return read.error !== null ? 'failed' : 'pending'
}

export function AlarmSettingsPage(): React.JSX.Element {
  const t = useNcT()
  const back = useContext(NcBackContext)
  const tabs = useContext(NcTabsContext)
  const verdict = useAdminVerdict()
  const me = useNcMe()
  const close = back ?? ((): void => undefined)
  const framed = (body: React.ReactNode): React.JSX.Element => (
    <PushedFrame
      title={t('v2.nc.alarm.title')}
      testID="nc-alarm-page"
      onClose={close}
      header={tabs}
    >
      {body}
    </PushedFrame>
  )
  if (verdict === 'pending') return framed(<BlockSkeleton />)
  if (verdict === 'not-admin') return framed(<AlarmNote text={t('v2.nc.alarm.notAdmin')} />)
  if (verdict === 'unknown') {
    return framed(<RetryNote text={t('v2.nc.alarm.verdictUnknown')} onRetry={me.reload} />)
  }
  return <AlarmSettingsBody onClose={close} />
}

function AlarmSettingsBody({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const t = useNcT()
  const tabs = useContext(NcTabsContext)
  const config = useAlarmConfig()
  const framed = (body: React.ReactNode): React.JSX.Element => (
    <PushedFrame
      title={t('v2.nc.alarm.title')}
      testID="nc-alarm-page"
      onClose={onClose}
      header={tabs}
    >
      {body}
    </PushedFrame>
  )
  if (config.data === undefined) {
    if (config.error === null) return framed(<BlockSkeleton />)
    return framed(
      <RetryNote
        text={t('v2.nc.alarm.loadFailed', { error: config.error })}
        onRetry={config.reload}
      />,
    )
  }
  if (config.data.deviceId === null) return framed(<AlarmNote text={t('v2.nc.alarm.noPanel')} />)
  return (
    <AlarmSettingsForm
      config={config.data}
      onLanded={config.set}
      reload={config.reload}
      onClose={onClose}
    />
  )
}

/** Every device id the page names: covered, excluded, listed, skipped, unreadable. */
function referencedIds(config: NcAlarmConfig): number[] {
  const ids = new Set<number>()
  for (const row of config.coverage) for (const id of alarmCoverageIds(row)) ids.add(id)
  const membership = alarmMembershipLists(config.settings)
  for (const list of membership.nonBlocking) for (const id of list.deviceIds) ids.add(id)
  for (const list of membership.blocking) for (const id of list.deviceIds) ids.add(id)
  for (const list of membership.secureOnArmOff) for (const id of list.deviceIds) ids.add(id)
  for (const row of config.live?.openings ?? []) for (const id of row.unknown) ids.add(id)
  return [...ids]
}

function SwitchNoticeLine({ notice }: { readonly notice: AlarmSwitchNotice }): React.JSX.Element {
  const t = useNcT()
  const modeName = (mode: AlarmArmMode): string => t(`v2.accessories.armMode.${mode}`)
  switch (notice.kind) {
    case 'refused':
      return (
        <AlarmNote
          tone="warning"
          testID="alarm-switch-refused"
          text={t('v2.nc.alarm.table.notice.refused', {
            name: notice.inFlight.name,
            mode: modeName(notice.inFlight.mode),
          })}
        />
      )
    case 'not-landed':
      return (
        <AlarmNote
          tone="warning"
          testID="alarm-switch-not-landed"
          text={t('v2.nc.alarm.table.notice.notLanded', {
            name: notice.write.name,
            mode: modeName(notice.write.mode),
          })}
        />
      )
    case 'failed':
      return (
        <AlarmNote
          tone="danger"
          testID="alarm-switch-failed"
          text={t('v2.nc.alarm.table.notice.failed', {
            name: notice.write.name,
            mode: modeName(notice.write.mode),
            error: notice.error,
          })}
        />
      )
  }
}

interface AlarmSettingsFormProps {
  readonly config: NcAlarmConfig
  readonly onLanded: (config: NcAlarmConfig) => void
  readonly reload: () => void
  readonly onClose: () => void
}

function AlarmSettingsForm({
  config,
  onLanded,
  reload,
  onClose,
}: AlarmSettingsFormProps): React.JSX.Element {
  const t = useNcT()
  const tabs = useContext(NcTabsContext)
  const confirm = useConfirm()
  const [modeTab, setModeTab] = useState<AlarmArmMode | null>(null)
  const [edits, setEdits] = useState<AlarmSettingsEdits>(EMPTY_ALARM_EDITS)
  // The settings as they were at the first edit: a later answer that differs means somebody else changed them.
  const [origin, setOrigin] = useState<NcAlarmSettings | null>(null)
  const [notLanded, setNotLanded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [mergedElsewhere, setMergedElsewhere] = useState(false)
  const fetchFresh = useFetchFreshAlarmConfig()
  const save = useSetAlarmConfig()
  const leaving = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const status = useAlarmStatus(true)
  const live = status.data?.live ?? config.live ?? undefined
  const referenced = useMemo(() => referencedIds(config), [config])
  const household = useHouseholdOpenings()
  const openingIds = useMemo(
    (): ReadonlySet<number> | null =>
      household.ids.data === undefined ? null : new Set(household.ids.data),
    [household.ids.data],
  )
  const openingsState = readStateOf(household.ids)
  const names = useDeviceFactsByIds(referenced)
  const areas = useAlarmAreas()

  const nameOf = useMemo<AlarmNameOf>(() => {
    const rows = new Map(
      resolveSelectedDevices(
        referenced,
        names.data,
        deviceListStateOf({ data: names.data, isError: names.error !== null }),
      ).map((row) => [row.id, row]),
    )
    const openNames = new Map<number, string>()
    for (const row of live?.openings ?? [])
      for (const d of row.devices) openNames.set(d.deviceId, d.name)
    return (id: number) => alarmDeviceLabel(id, rows, openNames)
  }, [live, names.data, names.error, referenced])

  const factsById = useMemo(
    () => new Map([...(names.data ?? []), ...(household.rows.data ?? [])].map((d) => [d.id, d])),
    [names.data, household.rows.data],
  )
  const candidateName = (id: number): string => {
    const label = nameOf(id)
    const fleetName = factsById.get(id)?.name ?? ''
    if (label.kind !== 'named' && fleetName !== '') return fleetName
    return labelText(label, id, t)
  }

  const latest = config.settings
  const optionsByMode = useMemo(
    () =>
      new Map(
        config.coverage.map((row) => [
          row.mode,
          nonBlockingOptions({
            live,
            listed: nonBlockingFor(latest.nonBlocking, row.mode),
            openingIds,
          }),
        ]),
      ),
    [config.coverage, live, latest.nonBlocking, openingIds],
  )
  const sensorIds = useMemo((): readonly number[] => {
    const all = new Set<number>()
    for (const options of optionsByMode.values()) {
      for (const id of options.ids) if (nameOf(id).kind !== 'removed') all.add(id)
    }
    return [...all].sort((a, b) => a - b)
  }, [optionsByMode, nameOf])
  const alarmActive = ncAlarmPollMs(live?.state) === NC_ALARM_FAST_POLL_MS
  const candidatesSettled = openingsState !== 'pending' && !names.loading
  const sensors = useAlarmSensors(candidatesSettled ? sensorIds : NO_IDS, alarmActive)
  const sensorsRead: AlarmSensorsRead =
    sensors.error !== null
      ? { status: 'failed', error: sensors.error }
      : sensors.data !== undefined
        ? { status: 'answered', sensors: sensors.data.sensors }
        : { status: 'pending' }
  const sensorsRetry =
    sensorsRead.status === 'failed' && !alarmSensorsHubTooOld(sensorsRead.error)
      ? sensors.reload
      : null
  const alarmSwitch = useAlarmSwitch(onLanded, reload)

  const rowsFor = (
    mode: AlarmArmMode,
    coverage: NcAlarmConfig['coverage'][number],
  ): readonly AlarmSensorRow[] => {
    const ids = optionsByMode.get(mode)?.ids ?? []
    const membership = alarmMembershipLists(latest)
    return alarmSensorRows({
      candidates: ids.map((id): PickerDevice => {
        const facts = factsById.get(id)
        return {
          id,
          name: candidateName(id),
          ...(facts !== undefined
            ? { type: facts.type, location: facts.location, areaId: facts.areaId }
            : {}),
        }
      }),
      removedIds: new Set(ids.filter((id) => nameOf(id).kind === 'removed')),
      coverage,
      nonBlocking: nonBlockingFor(membership.nonBlocking, mode),
      blocking: blockingFor(membership.blocking, mode),
      secureOnArmOff: secureOnArmOffFor(membership.secureOnArmOff, mode),
      sensors: sensorsRead,
    })
  }

  const view = effectiveAlarmSettings(latest, edits)
  const patch = alarmSettingsPatch(latest, edits)
  const dirty = patch !== null
  const changedElsewhere = changedWhileEditing(origin, edits, latest)
  const busy = save.pending || refreshing
  const footerState = alarmFooterState(latest, edits, busy)

  const edit = (change: (prev: AlarmSettingsEdits) => AlarmSettingsEdits): void => {
    setOrigin((prev) => prev ?? latest)
    setNotLanded(false)
    setRefreshError(null)
    setMergedElsewhere(false)
    setEdits(change)
  }
  const reset = (): void => {
    setEdits(EMPTY_ALARM_EDITS)
    setOrigin(null)
    setNotLanded(false)
  }
  const send = async (fresh: NcAlarmConfig): Promise<void> => {
    const plan = planAlarmSave({
      origin,
      edits,
      fresh,
      abandoned: leaving.current || !mounted.current,
    })
    setRefreshing(false)
    if (plan.kind === 'abandoned') return
    setMergedElsewhere(plan.mergedElsewhere)
    if (plan.kind === 'nothing-to-send') {
      reset()
      return
    }
    const answer = await save.save(plan.patch)
    if (answer === null || !mounted.current) return
    onLanded(answer)
    if (alarmPatchLanded(plan.patch, answer.settings)) reset()
    else setNotLanded(true)
  }
  /** Save merges onto the hub's CURRENT config, re-read now; a failed re-read sends nothing. */
  const onSave = (): void => {
    if (patch === null || busy) return
    setRefreshing(true)
    setRefreshError(null)
    setNotLanded(false)
    fetchFresh().then(
      (fresh) => void send(fresh),
      (error: unknown) => {
        if (!mounted.current) return
        setRefreshing(false)
        setRefreshError(error instanceof Error ? error.message : String(error))
      },
    )
  }

  const askLeave = (): Promise<boolean> =>
    confirm({
      title: t('v2.nc.alarm.leave.title'),
      message: t('v2.nc.alarm.leave.body'),
      confirmLabel: t('v2.nc.alarm.leave.discard'),
      cancelLabel: t('v2.nc.alarm.leave.keep'),
      destructive: true,
    })
  const leave = async (): Promise<void> => {
    if (!(await draftGuard(() => leaveNeedsConfirm(dirty), askLeave)())) return
    leaving.current = true
    onClose()
  }
  // Switching to another Settings tab leaves this page too: the strip asks the same question first.
  useTabGuard(
    useContext(NcTabGuardContext),
    draftGuard(() => leaveNeedsConfirm(dirty), askLeave),
  )

  const activeRow =
    config.coverage.find((c) => c.mode === modeTab) ??
    config.coverage.find((c) => rowsFor(c.mode, c).length > 0) ??
    config.coverage[0]

  const footer = (
    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md }}>
      <ActionButton
        label={t('v2.nc.alarm.discard')}
        disabled={footerState.discardDisabled}
        onPress={reset}
      />
      <ActionButton
        label={t('v2.nc.alarm.save')}
        tone="primary"
        disabled={footerState.saveDisabled}
        onPress={onSave}
      />
    </View>
  )

  return (
    <PushedFrame
      title={t('v2.nc.alarm.title')}
      testID="nc-alarm-page"
      onClose={() => void leave()}
      header={tabs}
      footer={footer}
    >
      <View style={{ gap: SPACING.xl }}>
        <StateSection
          live={live}
          liveAt={status.at}
          onSettled={() => {
            reload()
            status.reload()
          }}
        />
        {activeRow === undefined ? null : (
          <SegmentedTabs<AlarmArmMode>
            options={config.coverage.map((row) => ({
              id: row.mode,
              label: t(`v2.accessories.armMode.${row.mode}`),
              count: rowsFor(row.mode, row).length,
            }))}
            value={activeRow.mode}
            onChange={setModeTab}
          />
        )}
        {sensorsRetry !== null ? <SensorsFailedNote onRetry={sensorsRetry} /> : null}
        {alarmSwitch.notice !== null ? <SwitchNoticeLine notice={alarmSwitch.notice} /> : null}
        {activeRow === undefined ? null : (
          <ModeCard
            key={activeRow.mode}
            coverage={activeRow}
            live={live}
            options={optionsByMode.get(activeRow.mode) ?? { ids: [], unresolved: true }}
            openingsState={openingsState}
            onRetryOpenings={household.ids.reload}
            nameOf={nameOf}
            rows={rowsFor(activeRow.mode, activeRow)}
            inFlight={alarmSwitch.inFlight}
            onSwitch={(r, kind, next) => alarmSwitch.press(activeRow.mode, r, kind, next)}
            areas={areas}
            delays={{
              exitDelaySec: modeDelayView(latest, edits, activeRow.mode, 'exitDelaySec'),
              entryDelaySec: modeDelayView(latest, edits, activeRow.mode, 'entryDelaySec'),
              triggeredDurationSec: modeDelayView(
                latest,
                edits,
                activeRow.mode,
                'triggeredDurationSec',
              ),
            }}
            onDelayType={(field, raw) =>
              edit((prev) => typeModeDelay(prev, activeRow.mode, field, raw))
            }
            onDelayCommit={(field) =>
              setEdits((prev) => commitModeDelay(prev, activeRow.mode, field))
            }
            onDelayDefault={(field) =>
              edit((prev) => setModeDelayDefault(prev, activeRow.mode, field))
            }
            disabled={busy}
          />
        )}
        <DelaysSection
          values={view}
          raw={edits.delays}
          disabled={busy}
          onType={(field, raw) => edit((prev) => typeDelay(prev, field, raw))}
          onCommit={(field) => setEdits((prev) => commitDelay(prev, field))}
        />
        {refreshError !== null ? (
          <AlarmNote
            text={t('v2.nc.alarm.refreshFailed', { error: refreshError })}
            tone="danger"
            testID="alarm-refresh-failed"
          />
        ) : null}
        {changedElsewhere || mergedElsewhere ? (
          <AlarmNote
            text={t('v2.nc.alarm.changedElsewhere')}
            tone="warning"
            testID="alarm-changed-elsewhere"
          />
        ) : null}
        {save.error !== null ? (
          <AlarmNote text={t('v2.nc.alarm.saveFailed', { error: save.error })} tone="danger" />
        ) : null}
        {notLanded ? (
          <AlarmNote
            text={t('v2.nc.alarm.saveNotLanded')}
            tone="danger"
            testID="alarm-save-not-landed"
          />
        ) : null}
        {dirty ? <AlarmNote text={t('v2.nc.alarm.unsaved')} tone="warning" /> : null}
      </View>
    </PushedFrame>
  )
}
