import type { ActionTarget } from '@dominevo/types'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Select } from '../../primitives/select'
import { useDomainChoices } from '../device-value-picker/action-target-label'
import { ViewSwitch } from '../view-switch'

export type DomainTarget = Extract<ActionTarget, { kind: 'domain' }>
export type TargetMode = 'devices' | 'domain'

const ANY = ''

export interface TargetModeSwitchProps {
  readonly value: TargetMode
  readonly onChange: (next: TargetMode) => void
}

/** Devices | By area/type: the two ways to name what a command goes to. */
export function TargetModeSwitch({ value, onChange }: TargetModeSwitchProps): ReactNode {
  const t = useUiText()
  return (
    <ViewSwitch
      ariaLabel={t('uiLibrary.commandField.targetMode', 'Target')}
      testId="command-target-mode"
      value={value}
      onChange={onChange}
      options={[
        { id: 'devices', label: t('uiLibrary.deviceActionPicker.byDevice', 'Devices') },
        { id: 'domain', label: t('uiLibrary.deviceActionPicker.byDomain', 'By area/type') },
      ]}
    />
  )
}

export interface DomainTargetFormProps {
  readonly value: DomainTarget
  readonly onChange: (next: DomainTarget) => void
}

/** The "By area/type" form: a type and an area, each optional. */
export function DomainTargetForm({ value, onChange }: DomainTargetFormProps): ReactNode {
  const t = useUiText()
  const choices = useDomainChoices()
  return (
    <div className="flex flex-col gap-2" data-testid="command-domain">
      <Select
        aria-label={t('uiLibrary.deviceActionPicker.type', 'Device type')}
        value={value.deviceType ?? ANY}
        onChange={(e) => {
          const picked = choices.types.find((c) => c.value === e.target.value)?.value
          onChange({
            kind: 'domain',
            ...(picked === undefined ? {} : { deviceType: picked }),
            ...(value.areaId === undefined ? {} : { areaId: value.areaId }),
          })
        }}
        options={[
          { value: ANY, label: t('uiLibrary.deviceActionPicker.anyType', 'Any type') },
          ...choices.types.map((c) => ({ value: c.value, label: c.label })),
        ]}
      />
      <Select
        aria-label={t('uiLibrary.deviceActionPicker.area', 'Area')}
        value={value.areaId ?? ANY}
        onChange={(e) =>
          onChange({
            kind: 'domain',
            ...(value.deviceType === undefined ? {} : { deviceType: value.deviceType }),
            ...(e.target.value === ANY ? {} : { areaId: e.target.value }),
          })
        }
        options={[
          { value: ANY, label: t('uiLibrary.deviceActionPicker.anyArea', 'Any area') },
          ...choices.areas.map((area) => ({ value: area.value, label: area.label })),
        ]}
      />
    </div>
  )
}
