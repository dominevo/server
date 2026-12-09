/**
 * The "Actions" field of a template: a list of entries (one chip each, editable,
 * removable) and "Add action…", which opens the shared command picker (the
 * library's `CommandField`) in a dialog; the same dialog edits an entry. This
 * file supplies what only the admin UI knows — the actions the chosen devices
 * all offer, their args, and the name of an entry.
 *
 * What the devices offer is unknown until their bindings answer: the select
 * then offers nothing rather than claiming the devices can do nothing (D315).
 */
import { type ActionTarget, type AutomationCommandStep, vocabTextFor } from '@dominevo/types'
import {
  Button,
  cn,
  INPUT_SHELL,
  Select,
  SelectedChip,
  useActionTargetLabel,
  useDeviceManagerListAreas,
} from '@dominevo/ui-library'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type ActionFleetDevice,
  domainDeviceIds,
  fleetActions,
  hasDynamicArg,
  targetActions,
} from '../../../components/device-do-action/action-picker-model'
import { useDevicesBoundCaps } from '../../../components/device-do-action/use-device-bound-caps'
import type { AutomationDevice } from '../automation/automation-data'
import { CommandArgs, CommandPickerDialog } from '../flow/CommandStep'
import {
  buildCommandStep,
  defaultArgValues,
  matchCommand,
  type StepArgValues,
  vocabLocale,
} from '../flow/command-vocab'

const NONE = ''

const NO_IDS: readonly number[] = []

function useOfferedActions(target: ActionTarget, devices: readonly AutomationDevice[]) {
  const { data: areas } = useDeviceManagerListAreas()
  const ids =
    target.kind === 'devices'
      ? target.ids
      : target.kind === 'domain'
        ? (domainDeviceIds(devices, areas, target) ?? NO_IDS)
        : NO_IDS
  const caps = useDevicesBoundCaps(ids)
  // A domain that covers no device is an answer (it offers nothing); an unread fleet is not.
  const answered =
    target.kind === 'domain'
      ? areas !== undefined && (ids.length === 0 || caps.data !== undefined)
      : caps.data !== undefined
  const fleet: readonly ActionFleetDevice[] = ids.map((id) => {
    const type = devices.find((d) => d.id === id)?.type
    return { id, caps: caps.data?.get(id) ?? [], ...(type === undefined ? {} : { type }) }
  })
  const actions = !answered
    ? []
    : target.kind === 'domain'
      ? fleetActions(fleet).filter((a) => !hasDynamicArg(a))
      : targetActions(fleet, target, {})
  return { known: answered, actions }
}

export interface ActionEditorProps {
  readonly target: ActionTarget
  readonly value: AutomationCommandStep | undefined
  readonly onChange: (next: AutomationCommandStep | undefined) => void
  readonly devices: readonly AutomationDevice[]
  readonly disabled?: boolean
  readonly testId?: string
}

/** One select over what the target offers, and the open args of the pick. */
export function ActionEditor({
  target,
  value,
  onChange,
  devices,
  disabled = false,
  testId = 'template-action-select',
}: ActionEditorProps) {
  const { t, i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const { known, actions } = useOfferedActions(target, devices)
  const picked = value === undefined ? undefined : actions.find((a) => a.id === value.actionId)
  const values: StepArgValues =
    picked === undefined || value === undefined
      ? {}
      : (matchCommand([picked], value)?.values ?? defaultArgValues(picked))

  const store = (actionId: string, argValues: StepArgValues | null): void => {
    const action = actions.find((a) => a.id === actionId)
    if (action === undefined) {
      onChange(undefined)
      return
    }
    onChange(buildCommandStep(action, target, argValues ?? defaultArgValues(action)))
  }

  const placeholder = known
    ? t('build.templates.choose', 'Choose…')
    : t('build.templates.readingActions', 'Reading what these devices can do…')
  const unpicked =
    value === undefined
      ? { value: NONE, label: placeholder }
      : {
          value: value.actionId,
          label: known
            ? t('build.templates.actionNotOffered', '{{id}} (not offered)', { id: value.actionId })
            : placeholder,
        }
  return (
    <>
      <Select
        data-testid={testId}
        aria-label={t('build.templates.actionLabel', 'Action')}
        disabled={disabled || !known}
        value={value?.actionId ?? NONE}
        onChange={(e) => store(e.target.value, null)}
        options={[
          ...(picked === undefined ? [unpicked] : []),
          ...actions.map((a) => ({ value: a.id, label: vocabTextFor(locale).text(a.label) })),
        ]}
      />
      {picked !== undefined && picked.openArgs.length > 0 && (
        <CommandArgs
          action={picked}
          deviceId={
            target.kind === 'devices' && target.ids.length === 1 ? (target.ids[0] ?? null) : null
          }
          values={values}
          locale={locale}
          variables={[]}
          onChange={(next) => store(picked.id, next)}
        />
      )}
    </>
  )
}

export interface TemplateActionPickerProps {
  readonly value: readonly AutomationCommandStep[]
  readonly onChange: (next: readonly AutomationCommandStep[]) => void
  readonly devices: readonly AutomationDevice[]
  readonly maxItems?: number
  readonly disabled?: boolean
  readonly testId?: string
}

const NEW_ENTRY: AutomationCommandStep = {
  kind: 'command',
  target: { kind: 'devices', ids: [] },
  actionId: '',
}

interface EntryProps {
  readonly step: AutomationCommandStep
  readonly devices: readonly AutomationDevice[]
  readonly onEdit?: () => void
  readonly onRemove?: () => void
}

/** One entry as a chip: "<action> · <target>", an action the hub no longer offers in warning. */
function Entry({ step, devices, onEdit, onRemove }: EntryProps): ReactNode {
  const { i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const where = useActionTargetLabel(step.target)
  const { known, actions } = useOfferedActions(step.target, devices)
  const offered = actions.find((a) => a.id === step.actionId)
  return (
    <SelectedChip
      label={`${offered === undefined ? step.actionId : vocabTextFor(locale).text(offered.label)} · ${where}`}
      warning={known && offered === undefined}
      testId="dap-entry"
      {...(onEdit === undefined ? {} : { onSelect: onEdit })}
      {...(onRemove === undefined ? {} : { onRemove })}
    />
  )
}

export function TemplateActionPicker({
  devices,
  value,
  onChange,
  maxItems,
  disabled = false,
  testId,
}: TemplateActionPickerProps): ReactNode {
  const { t } = useTranslation()
  // The entry being edited (its index), `null` = a new one, `undefined` = the dialog is closed.
  const [editing, setEditing] = useState<number | null | undefined>(undefined)
  const full = maxItems !== undefined && value.length >= maxItems
  const editedStep =
    editing === undefined || editing === null ? NEW_ENTRY : (value[editing] ?? NEW_ENTRY)
  return (
    <div data-testid={testId} className="flex flex-col gap-1.5">
      {value.length > 0 && (
        <div className="flex flex-col items-start gap-1">
          {value.map((step, index) => (
            <Entry
              // The index is the entry's address (`buttons.0.do.1`); a step has no other identity.
              key={index}
              step={step}
              devices={devices}
              {...(disabled
                ? {}
                : {
                    onEdit: () => setEditing(index),
                    onRemove: () => onChange(value.filter((_, i) => i !== index)),
                  })}
            />
          ))}
        </div>
      )}
      <Button
        variant="unstyled"
        type="button"
        data-testid="dap-add"
        disabled={disabled || full}
        className={cn(
          INPUT_SHELL,
          'h-7 w-full justify-between py-0 text-left text-xs text-foreground-subtle disabled:opacity-50',
        )}
        onClick={() => setEditing(null)}
      >
        <span className="truncate">{t('build.templates.addAction', 'Add action…')}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </Button>
      {editing !== undefined && (
        <CommandPickerDialog
          step={editedStep}
          devices={devices}
          variables={[]}
          singleTarget={false}
          allowTriggerDevice={false}
          confirmLabel={
            editing === null ? t('build.templates.addEntry', 'Add') : t('common.save', 'Save')
          }
          onCancel={() => setEditing(undefined)}
          onConfirm={(next) => {
            onChange(
              editing === null ? [...value, next] : value.map((v, i) => (i === editing ? next : v)),
            )
            setEditing(undefined)
          }}
        />
      )}
    </div>
  )
}
