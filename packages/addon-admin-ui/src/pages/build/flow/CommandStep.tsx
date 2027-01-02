/**
 * A "Device command" step, read as one sentence — "Open Kitchen blind to 40 %" —
 * with a Change button. Change opens the one device modal (`SourceSelector`,
 * `intent: 'action'`): pick the target and the command, fill its open args,
 * Confirm. The step is stored by vocabulary action id (D983):
 * `{ kind: 'command', target, actionId, args }`, with `onFor` when a "Turn on" is
 * turned off again (`TurnOffField`).
 *
 * Inside a repeat over devices (#500) the modal also offers "the device of this
 * round", with the commands EVERY device of the loop has.
 */

import type { ActionTarget, Locale, ResolvedVocabAction } from '@dominevo/types'
import { vocabTextFor } from '@dominevo/types'
import {
  Button,
  ItemFormDialog,
  MissingDeviceMarker,
  useMissingDeviceIds,
} from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type ActionPickDraft,
  ActionPicker,
} from '../../../components/device-do-action/ActionPicker'
import { canTurnOff } from '../../../components/device-do-action/turn-off'
import { TurnOffField, useTurnOffWords } from '../../../components/device-do-action/TurnOffField'
import type { AutomationDevice } from '../automation/automation-data'
import { useSourceEnd } from '../automation/trigger-rows-context'
import { ArgField, type ScopeVariable } from './ArgField'
import { BUILD_EXCLUDED_TYPES } from './build-device-filters'
import { describeCommandTokens, resolvedActionById, type TargetWords } from './command-phrase'
import { SentenceText } from './SentenceText'
import {
  buildCommandStep,
  type CommandStep as CommandStepValue,
  defaultArgValues,
  firstArgIssue,
  matchCommand,
  type StepArgValues,
  singleDeviceOf,
  vocabLocale,
} from './command-vocab'
import { DynamicArgField } from './DynamicArgField'

export interface CommandStepProps {
  readonly step: CommandStepValue
  readonly devices: readonly AutomationDevice[]
  readonly variables: readonly ScopeVariable[]
  /**
   * The devices of the repeat this step sits in, when that repeat runs once
   * for each device. Present (even empty) = the step may be aimed at the
   * device of the round; absent = it is not in such a loop.
   */
  readonly roundDevices?: readonly number[]
  /** Exactly one device, never a variable (a remote button binding). */
  readonly singleTarget?: boolean
  /**
   * False = the picker offers no "Turn off" row: the host stores a command alone and has nowhere
   * to keep the time (a button of a notification).
   */
  readonly withTurnOff?: boolean
  /**
   * Open the modal on mount when no command is picked yet (a step just added).
   * False = an empty "Choose" row that opens only on click (a selected remote button).
   */
  readonly autoOpen?: boolean
  /** Takes the whole step out of its list: the way to remove its last missing device. */
  readonly onRemoveStep?: () => void
  readonly onChange: (next: CommandStepValue) => void
}

function useTargetWords(devices: readonly AutomationDevice[]): TargetWords {
  const { t } = useTranslation()
  return {
    deviceName: (id) => devices.find((d) => d.id === id)?.name ?? `#${String(id)}`,
    triggerDevice: t('flow.command.triggerDevice'),
    roundDevice: t('automation.repeat.itemHint', 'the device of this round'),
    someDevices: t('flow.command.domainDevices'),
  }
}

export function CommandStep({
  step,
  devices,
  variables,
  roundDevices,
  singleTarget = false,
  withTurnOff = true,
  autoOpen = true,
  onRemoveStep,
  onChange,
}: CommandStepProps) {
  const { t, i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const words = useTargetWords(devices)
  const [open, setOpen] = useState(autoOpen && step.actionId === '')
  const named = step.target.kind === 'devices' ? step.target.ids : []
  const missing = useMissingDeviceIds(named)
  const turnOff = useTurnOffWords()(step.onFor, useSourceEnd())
  const sentence = describeCommandTokens(step, locale, words, deviceTypeOf(step.target, devices))
  // A missing device is taken out before the picker opens: it can never be picked again.
  const withoutMissing: CommandStepValue =
    step.target.kind === 'devices'
      ? { ...step, target: { ...step.target, ids: named.filter((id) => !missing.includes(id)) } }
      : step
  const removeMissing = (id: number): void => {
    const left = named.filter((other) => other !== id)
    if (left.length === 0 && onRemoveStep !== undefined) onRemoveStep()
    else if (step.target.kind === 'devices')
      onChange({ ...step, target: { ...step.target, ids: left } })
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="command-step">
      <p className="min-w-0 flex-1 text-sm text-foreground" data-testid="command-step-phrase">
        {sentence === null ? (
          <span className="text-foreground-subtle">{t('flow.command.pickCommand')}</span>
        ) : (
          <>
            <SentenceText tokens={sentence} />
            {turnOff !== null && (
              <span className="text-foreground-muted" data-testid="command-step-turn-off">
                {' · '}
                {turnOff}
              </span>
            )}
          </>
        )}
      </p>
      <Button
        variant="outline"
        size="sm"
        data-testid="command-step-change"
        onClick={() => setOpen(true)}
      >
        {step.actionId === '' ? t('flow.command.choose') : t('flow.command.change')}
      </Button>
      {missing.length > 0 && (
        <div className="w-full space-y-1">
          {missing.map((id) => (
            <MissingDeviceMarker
              key={id}
              deviceId={id}
              onReplace={() => setOpen(true)}
              onRemove={() => removeMissing(id)}
            />
          ))}
        </div>
      )}
      {open && (
        <CommandPickerDialog
          step={withoutMissing}
          devices={devices}
          variables={variables}
          singleTarget={singleTarget}
          withTurnOff={withTurnOff}
          {...(roundDevices === undefined ? {} : { roundDevices })}
          onCancel={() => setOpen(false)}
          onConfirm={(next) => {
            setOpen(false)
            onChange(next)
          }}
        />
      )}
    </div>
  )
}

function deviceTypeOf(
  target: ActionTarget | null,
  devices: readonly AutomationDevice[],
): string | undefined {
  if (target?.kind !== 'devices') return undefined
  const first = target.ids[0]
  return devices.find((d) => d.id === first)?.type
}

interface CommandPickerDialogProps {
  readonly step: CommandStepValue
  readonly devices: readonly AutomationDevice[]
  readonly variables: readonly ScopeVariable[]
  readonly roundDevices?: readonly number[]
  readonly singleTarget: boolean
  readonly withTurnOff: boolean
  readonly onCancel: () => void
  readonly onConfirm: (next: CommandStepValue) => void
}

function initialDraft(step: CommandStepValue): ActionPickDraft {
  const emptyDevices = step.target.kind === 'devices' && step.target.ids.length === 0
  return {
    target: emptyDevices ? null : step.target,
    actionId: step.actionId === '' ? null : step.actionId,
  }
}

/** The device modal in action mode, with the command's open args as step 3. */
export function CommandPickerDialog({
  step,
  devices,
  variables,
  roundDevices,
  singleTarget,
  withTurnOff,
  onCancel,
  onConfirm,
}: CommandPickerDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const [draft, setDraft] = useState<ActionPickDraft>(() => initialDraft(step))
  const action =
    draft.actionId === null
      ? undefined
      : resolvedActionById(draft.actionId, deviceTypeOf(draft.target, devices))
  const [values, setValues] = useState<StepArgValues>(() =>
    action === undefined ? {} : (matchCommand([action], step)?.values ?? defaultArgValues(action)),
  )
  const [onFor, setOnFor] = useState(step.onFor)
  const bySource = useSourceEnd()
  const issue = action === undefined ? null : firstArgIssue(action, values)
  const offable = withTurnOff && action !== undefined && canTurnOff(action.id)
  const ready = draft.target !== null && action !== undefined && issue === null
  const change = (next: ActionPickDraft): void => {
    if (next.actionId !== draft.actionId) {
      const picked =
        next.actionId === null
          ? undefined
          : resolvedActionById(next.actionId, deviceTypeOf(next.target, devices))
      setValues(picked === undefined ? {} : defaultArgValues(picked))
      setOnFor(undefined)
    }
    setDraft(next)
  }
  return (
    <ItemFormDialog
      open
      onClose={onCancel}
      title={t('flow.command.dialogTitle')}
      width="xl"
      fill
      testId="command-picker-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            disabled={!ready}
            data-testid="command-picker-confirm"
            onClick={() => {
              if (draft.target === null || action === undefined || issue !== null) return
              const next = buildCommandStep(action, draft.target, values)
              onConfirm(offable && onFor !== undefined ? { ...next, onFor } : next)
            }}
          >
            {t('flow.command.use')}
          </Button>
        </>
      }
    >
      <ActionPicker
        value={draft}
        onChange={change}
        allowTriggerDevice={!singleTarget}
        multiple={!singleTarget}
        excludeTypes={BUILD_EXCLUDED_TYPES}
        fillHeight
        {...(roundDevices === undefined ? {} : { roundDevices })}
        args={
          action !== undefined && action.openArgs.length > 0 ? (
            <CommandArgs
              action={action}
              deviceId={draft.target === null ? null : singleDeviceOf({ target: draft.target })}
              values={values}
              locale={locale}
              variables={variables}
              onChange={setValues}
            />
          ) : offable ? (
            <TurnOffField
              value={onFor}
              byArea={false}
              bySource={bySource}
              testId="command-turn-off"
              onChange={setOnFor}
            />
          ) : null
        }
      />
    </ItemFormDialog>
  )
}

export interface CommandArgsProps {
  readonly action: ResolvedVocabAction
  /** The one device the command goes to, when it is one: a `dynamic` list is read from it. */
  readonly deviceId: number | null
  readonly values: StepArgValues
  readonly locale: Locale
  readonly variables: readonly ScopeVariable[]
  readonly onChange: (values: StepArgValues) => void
}

/** Step 3: one labelled field per open arg. */
export function CommandArgs({
  action,
  deviceId,
  values,
  locale,
  variables,
  onChange,
}: CommandArgsProps) {
  return (
    <div className="flex flex-wrap items-start gap-3" data-testid="command-args">
      {action.openArgs.map((arg) => {
        const value = values[arg.key]
        if (value === undefined) return null
        const set = (next: typeof value): void => onChange({ ...values, [arg.key]: next })
        return (
          <label key={arg.key} className="flex flex-col gap-1 text-caption text-foreground">
            {vocabTextFor(locale).text(arg.label)}
            {deviceId === null ? (
              <ArgField
                arg={arg}
                locale={locale}
                variables={variables}
                value={value}
                onChange={set}
              />
            ) : (
              <DynamicArgField
                deviceId={deviceId}
                cap={action.cap}
                arg={arg}
                locale={locale}
                variables={variables}
                value={value}
                onChange={set}
              />
            )}
          </label>
        )
      })}
    </div>
  )
}
