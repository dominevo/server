/**
 * The command picker of the shared action block (`CommandStep` mounts it): "what should it
 * DO" as the library's `CommandField` — three numbered columns that read left to right, each
 * scrolling on its own, steps on a narrow container (D1138). Two ways in, one toggle:
 *
 *  - By device: devices (one or several, plus "the device that triggered this run" / "the
 *    device of this round", or an area/type when the host offers it), then the commands they
 *    ALL offer, then the value of the picked command;
 *  - By command: every command at least one device offers, grouped by cap and searchable,
 *    then the devices that offer the picked one, then its value.
 *
 * The host supplies the command's open args (`args`, the value column) and decides when
 * Confirm is allowed. Controlled: the value is the draft target and action id.
 */

import type { ActionTarget, Locale, ResolvedVocabAction } from '@dominevo/types'
import { offeredActionsWith, REPEAT_ITEM_VAR, vocabTextFor } from '@dominevo/types'
import {
  CommandField,
  type CommandOrder,
  type DeviceListState,
  type DeviceValueGroup,
  DeviceValueGroupList,
  DeviceValuePanel,
  DomainTargetForm,
  Input,
  type PickedValue,
  Radio,
  type TargetMode,
  TargetModeSwitch,
  useActionTargetLabel,
  useDeviceManagerListAll,
  useDeviceManagerListAreas,
  useRecentDevices,
} from '@dominevo/ui-library'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useActionGateAnswers,
  useDynamicOfferAnswers,
} from '../../pages/build/flow/use-dynamic-choices'
import { type PickerDevice, toPickerDevices } from '../device/customize/source-picker-model'
import { vocabularyCapTitle } from '../device/customize/vocabulary-field-label'
import {
  type ActionFleetDevice,
  type ActionPickMode,
  type DomainDevice,
  domainDeviceIds,
  fleetActions,
  groupActionsByCap,
  hasDynamicArg,
  keepCompatibleAction,
  keepOfferingDevices,
  matchesActionQuery,
  TRIGGER_DEVICE_VAR,
  targetActions,
  targetDeviceIds,
} from './action-picker-model'
import { useDevicesBoundCaps } from './use-device-bound-caps'

/** What the operator has picked so far. */
export interface ActionPickDraft {
  readonly target: ActionTarget | null
  readonly actionId: string | null
}

export interface CommandPickerProps {
  readonly value: ActionPickDraft
  readonly onChange: (next: ActionPickDraft) => void
  /** Offer "the device that triggered this run" (`{ $var: 'deviceId' }`). */
  readonly allowTriggerDevice?: boolean
  /** The devices of the repeat around the step: offers "the device of this round". */
  readonly roundDevices?: readonly number[]
  /** Several devices may be picked (default); false = exactly one. */
  readonly multiple?: boolean
  /** Device types this surface never offers. */
  readonly excludeTypes?: readonly string[]
  /** Given: the devices column also offers "By area/type" (a domain target), read over these devices. */
  readonly domainDevices?: readonly DomainDevice[]
  /** The value column: the picked command's open args. */
  readonly args?: ReactNode
  readonly fillHeight?: boolean
}

function localeOf(language: string): Locale {
  return language.toLowerCase().startsWith('it') ? 'it' : 'en'
}

function listStateOf(devices: string, caps: string): DeviceListState {
  if (devices === 'error' || caps === 'error') return 'failed'
  if (devices === 'pending' || caps === 'pending') return 'pending'
  return 'answered'
}

/** The same fleet, with the binding answer folded in. */
function useActionFleet(excludeTypes: readonly string[] | undefined): {
  readonly fleet: readonly ActionFleetDevice[]
  readonly listState: DeviceListState
} {
  const devices = useDeviceManagerListAll({ projection: 'slim' })
  const rows = useMemo<readonly PickerDevice[]>(() => {
    const all = devices.status === 'success' ? toPickerDevices(devices.data) : []
    const excluded = new Set(excludeTypes ?? [])
    return all.filter((row) => !excluded.has(row.type))
  }, [devices.status, devices.data, excludeTypes])
  const caps = useDevicesBoundCaps(rows.map((row) => row.id))
  const fleet = useMemo(
    () =>
      rows.map((row) => ({
        id: row.id,
        type: row.type,
        caps: caps.data?.get(row.id) ?? [],
      })),
    [rows, caps.data],
  )
  const capsStatus = rows.length === 0 && devices.status === 'success' ? 'success' : caps.status
  return { fleet, listState: listStateOf(devices.status, capsStatus) }
}

function actionGroups(
  actions: readonly ResolvedVocabAction[],
  locale: Locale,
  language: string,
): readonly DeviceValueGroup[] {
  return groupActionsByCap(actions).map((group) => ({
    cap: group.cap,
    title: vocabularyCapTitle(group.cap, language),
    rows: group.actions.map((action) => ({
      cap: action.cap,
      path: action.id,
      label: vocabTextFor(locale).text(action.label),
      valueText: '',
    })),
  }))
}

interface PseudoTargetsProps {
  readonly target: ActionTarget | null
  readonly allowTriggerDevice: boolean
  readonly round: boolean
  readonly onPick: (target: ActionTarget) => void
}

/** "The device that triggered this run" / "the device of this round", above the list. */
function PseudoTargets({
  target,
  allowTriggerDevice,
  round,
  onPick,
}: PseudoTargetsProps): ReactNode {
  const { t } = useTranslation()
  const entries = [
    ...(allowTriggerDevice
      ? [{ name: TRIGGER_DEVICE_VAR, label: t('customize.sourceSelector.action.triggerDevice') }]
      : []),
    ...(round
      ? [{ name: REPEAT_ITEM_VAR, label: t('customize.sourceSelector.action.roundDevice') }]
      : []),
  ]
  if (entries.length === 0) return null
  return (
    <ul className="flex flex-col gap-1" data-testid="action-pseudo-targets">
      {entries.map((entry) => (
        <li key={entry.name}>
          <label className="flex items-center gap-2 text-caption text-foreground">
            <Radio
              name="action-pseudo-target"
              checked={target?.kind === 'var' && target.name === entry.name}
              data-testid={`action-target-var-${entry.name}`}
              onChange={() => onPick({ kind: 'var', name: entry.name })}
            />
            <span>{entry.label}</span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** The picked target, named through the shared resolvers; a variable by its sentence. */
function TargetName({ target }: { readonly target: ActionTarget }): ReactNode {
  const { t } = useTranslation()
  const named = useActionTargetLabel(target)
  if (target.kind === 'var') {
    return target.name === TRIGGER_DEVICE_VAR
      ? t('customize.sourceSelector.action.triggerDevice')
      : target.name === REPEAT_ITEM_VAR
        ? t('customize.sourceSelector.action.roundDevice')
        : named
  }
  return named
}

/**
 * A command whose argument the device answers (a `dynamic` offer: its presets)
 * can be sent to one device only: picking another replaces the first.
 */
function oneDeviceForDynamic(
  target: ActionTarget | null,
  action: ResolvedVocabAction | undefined,
): ActionTarget | null {
  if (target?.kind !== 'devices' || target.ids.length <= 1 || action === undefined) return target
  if (!action.openArgs.some((arg) => arg.offer.kind === 'dynamic')) return target
  const last = target.ids[target.ids.length - 1]
  return last === undefined ? target : { kind: 'devices', ids: [last] }
}

export function CommandPicker({
  value,
  onChange,
  allowTriggerDevice = false,
  roundDevices,
  multiple = true,
  excludeTypes,
  domainDevices,
  args,
  fillHeight = false,
}: CommandPickerProps): ReactNode {
  const { t, i18n } = useTranslation()
  const locale = localeOf(i18n.language)
  const [mode, setMode] = useState<ActionPickMode>('by-device')
  const [query, setQuery] = useState('')
  const { fleet, listState } = useActionFleet(excludeTypes)
  const { data: areas } = useDeviceManagerListAreas(undefined, {
    enabled: domainDevices !== undefined,
  })
  const recents = useRecentDevices('command-devices')
  const context = useMemo(
    () => (roundDevices === undefined ? {} : { roundDevices }),
    [roundDevices],
  )
  const targetMode: TargetMode = value.target?.kind === 'domain' ? 'domain' : 'devices'
  const [domainOpen, setDomainOpen] = useState(targetMode === 'domain')
  const domainMode = domainDevices !== undefined && (domainOpen || targetMode === 'domain')

  // A domain offers what the devices it covers offer, minus the commands answered per device;
  // until the areas and the bindings answered it offers nothing, and drops nothing (D315).
  const domainKnown = areas !== undefined && listState === 'answered'
  const domainActions = (target: ActionTarget | null): readonly ResolvedVocabAction[] => {
    if (target?.kind !== 'domain' || domainDevices === undefined || !domainKnown) return []
    const covered = new Set(domainDeviceIds(domainDevices, areas, target) ?? [])
    return fleetActions(fleet.filter((device) => covered.has(device.id))).filter(
      (action) => !hasDynamicArg(action),
    )
  }
  const offeredFor = (target: ActionTarget | null): readonly ResolvedVocabAction[] =>
    target?.kind === 'domain' ? domainActions(target) : targetActions(fleet, target, context)
  const keepActionFor = (target: ActionTarget | null, actionId: string | null): string | null => {
    if (target?.kind === 'domain') {
      if (actionId === null || !domainKnown) return actionId
      return domainActions(target).some((a) => a.id === actionId) ? actionId : null
    }
    return keepCompatibleAction(fleet, target, actionId, context)
  }

  const targeted = useMemo(
    () => (value.target?.kind === 'domain' ? [] : targetActions(fleet, value.target, context)),
    [fleet, value.target, context],
  )
  // One device: a command whose list that device ANSWERED empty is withdrawn
  // (a siren that counts no plays), and so is one whose `offeredWhen` read
  // ANSWERED false (a switch that only reports, D1058); a failed or pending
  // read keeps it (D315).
  const oneDevice =
    value.target?.kind === 'devices' && value.target.ids.length === 1
      ? (value.target.ids[0] ?? null)
      : null
  const answerOf = useDynamicOfferAnswers(oneDevice, targeted)
  const gateOf = useActionGateAnswers(oneDevice, targeted)
  const offered =
    value.target?.kind === 'domain'
      ? domainActions(value.target)
      : oneDevice === null
        ? targeted
        : offeredActionsWith(targeted, answerOf, gateOf)
  const everyAction = useMemo(() => fleetActions(fleet), [fleet])
  const pickedAction = everyAction.find((a) => a.id === value.actionId)
  const setTarget = (picked: ActionTarget | null): void => {
    const target = oneDeviceForDynamic(picked, mode === 'by-action' ? pickedAction : undefined)
    // By device, or any domain: a new target keeps the command only if it still offers it.
    // By command over devices: the device list already offers only the picked command.
    const actionId =
      mode === 'by-device' || target?.kind === 'domain'
        ? keepActionFor(target, value.actionId)
        : value.actionId
    onChange({ target, actionId })
  }
  const setAction = (actionId: string | null): void => {
    const target =
      mode === 'by-action' && actionId !== null
        ? keepOfferingDevices(fleet, value.target, actionId)
        : value.target
    onChange({ target, actionId })
  }

  const deviceRequires =
    mode === 'by-action' && value.actionId !== null ? { actions: [value.actionId] } : undefined
  const pickedDevices = targetDeviceIds(value.target).map((deviceId): PickedValue => ({ deviceId }))
  const onSelectDevice = (next: PickedValue): void => {
    recents.push(next.deviceId)
    const ids = targetDeviceIds(value.target)
    const nextIds = multiple
      ? ids.includes(next.deviceId)
        ? ids.filter((id) => id !== next.deviceId)
        : [...ids, next.deviceId]
      : ids.length === 1 && ids[0] === next.deviceId
        ? []
        : [next.deviceId]
    setTarget(nextIds.length === 0 ? null : { kind: 'devices', ids: nextIds })
  }
  const switchTargetMode = (next: TargetMode): void => {
    setDomainOpen(next === 'domain')
    setTarget(next === 'domain' ? { kind: 'domain' } : null)
  }

  const waitsForAction = mode === 'by-action' && value.actionId === null
  const deviceColumn = (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="action-device-column">
      {domainDevices !== undefined && (
        <TargetModeSwitch value={domainMode ? 'domain' : 'devices'} onChange={switchTargetMode} />
      )}
      {domainMode && value.target?.kind === 'domain' ? (
        <DomainTargetForm value={value.target} onChange={setTarget} />
      ) : (
        <>
          <PseudoTargets
            target={value.target}
            allowTriggerDevice={
              allowTriggerDevice && (mode === 'by-device' || value.actionId !== null)
            }
            round={roundDevices !== undefined}
            onPick={setTarget}
          />
          {waitsForAction ? (
            <p className="text-caption text-foreground-subtle">
              {t('customize.sourceSelector.action.pickActionFirst')}
            </p>
          ) : (
            <DeviceValuePanel
              requires={deviceRequires}
              excludeTypes={excludeTypes}
              kind="device"
              multiple={multiple}
              picked={pickedDevices}
              onSelect={onSelectDevice}
              railFirst={false}
              filterPlacement="above"
              requiresLabel={
                pickedAction === undefined
                  ? undefined
                  : vocabTextFor(locale).text(pickedAction.label)
              }
              recentIds={recents.ids}
              autoFocus={mode === 'by-device'}
              fill
            />
          )}
        </>
      )}
    </div>
  )

  const listed = mode === 'by-device' ? offered : everyAction
  const filtered = listed.filter((action) =>
    matchesActionQuery(action, locale, vocabularyCapTitle(action.cap, i18n.language), query),
  )
  const commandColumn = (
    <div className="flex min-h-0 flex-col gap-2" data-testid="action-command-column">
      {(mode === 'by-action' || listed.length >= 8) && (
        <Input
          type="search"
          value={query}
          aria-label={t('customize.sourceSelector.action.search')}
          placeholder={t('customize.sourceSelector.action.search')}
          data-testid="action-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {mode === 'by-device' && value.target === null ? (
        <p className="text-caption text-foreground-subtle">
          {t('customize.sourceSelector.action.pickDeviceFirst')}
        </p>
      ) : listState === 'pending' ? (
        <p role="status" className="text-caption text-foreground-subtle">
          {t('customize.sourceSelector.action.loading')}
        </p>
      ) : filtered.length === 0 ? (
        <p className="text-caption text-foreground-subtle" data-testid="action-none">
          {query.trim() !== ''
            ? t('customize.sourceSelector.action.noMatch', { query })
            : targetDeviceIds(value.target).length > 1
              ? t('customize.sourceSelector.action.noCommon')
              : t('customize.sourceSelector.action.none')}
        </p>
      ) : (
        <DeviceValueGroupList
          name="action-command"
          groups={actionGroups(filtered, locale, i18n.language)}
          value={
            value.actionId === null
              ? null
              : {
                  cap: listed.find((a) => a.id === value.actionId)?.cap ?? '',
                  path: value.actionId,
                }
          }
          rowTestId={(row) => `action-row-${row.path}`}
          onPick={(pick) => setAction(pick.path)}
        />
      )}
    </div>
  )

  const hasArgs = args !== undefined && args !== null
  const valueColumn =
    value.actionId === null || value.target === null ? (
      <p className="text-caption text-foreground-subtle" data-testid="action-value-wait">
        {t('customize.sourceSelector.action.pickBothFirst')}
      </p>
    ) : hasArgs ? (
      <div data-testid="action-args" className="flex flex-col gap-2">
        {args}
      </div>
    ) : (
      <p className="text-caption text-foreground-subtle" data-testid="action-value-none">
        {t('customize.sourceSelector.action.noValue')}
      </p>
    )

  const order: CommandOrder = mode === 'by-device' ? 'device-first' : 'command-first'
  const labelled = listed.find((a) => a.id === value.actionId) ?? pickedAction
  const commandLabel =
    value.actionId === null
      ? null
      : labelled === undefined
        ? value.actionId
        : vocabTextFor(locale).text(labelled.label)
  return (
    <CommandField
      order={order}
      onOrderChange={(next) => {
        const nextMode: ActionPickMode = next === 'device-first' ? 'by-device' : 'by-action'
        if (nextMode === 'by-device') {
          const actionId = keepActionFor(value.target, value.actionId)
          if (actionId !== value.actionId) onChange({ target: value.target, actionId })
        }
        setMode(nextMode)
        setQuery('')
      }}
      targetLabel={value.target === null ? null : <TargetName target={value.target} />}
      onClearTarget={() => setTarget(null)}
      commandLabel={commandLabel}
      onClearCommand={() => setAction(null)}
      devices={deviceColumn}
      commands={commandColumn}
      value={valueColumn}
      hasTarget={value.target !== null}
      hasCommand={value.actionId !== null}
      fillHeight={fillHeight}
    />
  )
}
