/**
 * The "Actions" field of a template: the shared device picker in its action
 * mode. The library draws the field and its two pages; this file supplies what
 * only the admin UI knows — the actions the chosen devices all offer, their
 * args, and the name of an entry.
 *
 * What the devices offer is unknown until their bindings answer: the select
 * then offers nothing rather than claiming the devices can do nothing (D315).
 */
import {
  type Area,
  type ActionTarget,
  type AutomationCommandStep,
  areaIncludes,
  vocabTextFor,
} from '@dominevo/types'
import {
  type DeviceActionEditorProps,
  type DeviceActionEntryLabel,
  DeviceActionPicker,
  Select,
  useActionTargetLabel,
  useDeviceManagerListAreas,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import {
  type ActionFleetDevice,
  fleetActions,
  hasDynamicArg,
  targetActions,
} from '../../../components/device-do-action/action-picker-model'
import { useDevicesBoundCaps } from '../../../components/device-do-action/use-device-bound-caps'
import type { AutomationDevice } from '../automation/automation-data'
import { canTurnOff } from '../../../components/device-do-action/turn-off'
import { TurnOffField, useTurnOffWords } from '../../../components/device-do-action/TurnOffField'
import { CommandArgs } from '../flow/CommandStep'
import {
  buildCommandStep,
  defaultArgValues,
  matchCommand,
  type StepArgValues,
  vocabLocale,
} from '../flow/command-vocab'

const NONE = ''

/**
 * The ids of the devices a domain target covers: its type and its area (descendant
 * areas included, through `areaIncludes`), each optional. An unread area list is
 * `null`; an area id that is no area covers nothing.
 */
export function domainDeviceIds(
  devices: readonly AutomationDevice[],
  areas: readonly Area[] | undefined,
  target: Extract<ActionTarget, { kind: 'domain' }>,
): readonly number[] | null {
  if (areas === undefined) return null
  // A legacy room label selects nothing (the server does the same), never every device of the type.
  if (target.roomId !== undefined && target.areaId === undefined) return []
  const inArea = target.areaId === undefined ? null : areaIncludes(areas, target.areaId)
  return devices
    .filter(
      (device) =>
        (target.deviceType === undefined || device.type === target.deviceType) &&
        (inArea === null ||
          (device.areaId !== undefined && device.areaId !== null && inArea.has(device.areaId))),
    )
    .map((device) => device.id)
}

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

export interface ActionEditorProps extends DeviceActionEditorProps {
  readonly devices: readonly AutomationDevice[]
  readonly disabled?: boolean
  readonly testId?: string
  /** The host has its own input for when the device is turned off: the row is not drawn here. */
  readonly ownTurnOff?: boolean
}

/** One select over what the target offers, the open args of the pick and, for a "Turn on", its way back. */
export function ActionEditor({
  target,
  value,
  onChange,
  devices,
  disabled = false,
  testId = 'template-action-select',
  ownTurnOff = false,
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
      {!ownTurnOff && picked !== undefined && value !== undefined && canTurnOff(picked.id) && (
        <TurnOffField
          value={value.onFor}
          byArea={false}
          disabled={disabled}
          testId={`${testId}-turn-off`}
          onChange={(onFor) => {
            const { onFor: _old, ...rest } = value
            onChange(onFor === undefined ? rest : { ...rest, onFor })
          }}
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
  readonly recentKey?: string
  readonly testId?: string
}

export function TemplateActionPicker({ devices, ...props }: TemplateActionPickerProps) {
  const { i18n } = useTranslation()
  const locale = vocabLocale(i18n.language)
  const turnOffWords = useTurnOffWords()
  const useEntryLabel = (step: AutomationCommandStep): DeviceActionEntryLabel => {
    const where = useActionTargetLabel(step.target)
    const { known, actions } = useOfferedActions(step.target, devices)
    const offered = actions.find((a) => a.id === step.actionId)
    const off = turnOffWords(step.onFor)
    const name = offered === undefined ? step.actionId : vocabTextFor(locale).text(offered.label)
    return {
      label: [name, where, ...(off === null ? [] : [off])].join(' · '),
      warning: known && offered === undefined,
    }
  }
  return (
    <DeviceActionPicker
      {...props}
      useEntryLabel={useEntryLabel}
      renderEditor={(editor) => <ActionEditor {...editor} devices={devices} />}
    />
  )
}
