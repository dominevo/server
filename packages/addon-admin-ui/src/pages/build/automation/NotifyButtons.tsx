/**
 * The buttons under a "Send notification" step (D1155): each one is a label
 * and ONE device command, picked through the same command modal as a "Device
 * command" step. A tap runs the command as it is, so a command that needs a
 * value (a position, a temperature) is refused here rather than at send time.
 */

import {
  type AutomationNotifyButton,
  NC_DEVICE_COMMAND_BUTTON_LABEL_MAX,
  NC_DEVICE_COMMAND_BUTTONS_MAX,
  tapRunnableVocabAction,
} from '@dominevo/types'
import { Button, IconButton, Input } from '@dominevo/ui-library'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScopeVariable } from '../flow/ArgField'
import { CommandStep } from '../flow/CommandStep'
import { type CommandStep as CommandStepValue, singleDeviceOf } from '../flow/command-vocab'
import type { AutomationDevice } from './automation-data'
import { PickerLabel } from './FieldPicker'

export interface NotifyButtonsProps {
  /** The index of the notify step, for the test ids. */
  readonly index: number
  readonly buttons: readonly AutomationNotifyButton[] | undefined
  readonly devices: readonly AutomationDevice[]
  readonly variables: readonly ScopeVariable[]
  /** `undefined` when the last button is removed: the step stores no empty list. */
  readonly onChange: (next: readonly AutomationNotifyButton[] | undefined) => void
}

/** A button nothing was picked for yet: the recipe refuses it until a command is chosen. */
const EMPTY_BUTTON: AutomationNotifyButton = {
  label: '',
  deviceId: 0,
  actionId: '',
}

/** The button as the command modal reads it. */
function commandOf(button: AutomationNotifyButton): CommandStepValue {
  return {
    kind: 'command',
    target: {
      kind: 'devices',
      ids: button.actionId === '' ? [] : [button.deviceId],
    },
    actionId: button.actionId,
  }
}

/** The picked command as a button, or null when a tap could not run it. */
export function buttonFromCommand(
  button: AutomationNotifyButton,
  picked: CommandStepValue,
): AutomationNotifyButton | null {
  const deviceId = singleDeviceOf(picked)
  // a button stores a command alone: a time it cannot keep is refused, never dropped
  if (deviceId === null || picked.onFor !== undefined) return null
  if (tapRunnableVocabAction(picked.actionId).status !== 'ok') return null
  return { label: button.label, deviceId, actionId: picked.actionId }
}

export function NotifyButtons({
  index,
  buttons,
  devices,
  variables,
  onChange,
}: NotifyButtonsProps) {
  const { t } = useTranslation()
  const rows = buttons ?? []
  const [refused, setRefused] = useState<number | null>(null)
  const replace = (at: number, next: AutomationNotifyButton): void =>
    onChange(rows.map((row, i) => (i === at ? next : row)))
  const remove = (at: number): void => {
    const next = rows.filter((_, i) => i !== at)
    setRefused(null)
    onChange(next.length === 0 ? undefined : next)
  }
  return (
    <div className="space-y-2" data-testid={`notify-buttons-${String(index)}`}>
      <PickerLabel>{t('automation.notify.buttons', 'Buttons (optional)')}</PickerLabel>
      {rows.map((button, at) => {
        const id = `${String(index)}-${String(at)}`
        return (
          // rows have no identity of their own: the position is the key
          <div key={id} className="space-y-1" data-testid={`notify-button-${id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-full sm:w-48"
                data-testid={`notify-button-label-${id}`}
                aria-label={t('automation.notify.buttonLabel', 'Button text')}
                placeholder={t('automation.notify.buttonLabel', 'Button text')}
                maxLength={NC_DEVICE_COMMAND_BUTTON_LABEL_MAX}
                value={button.label}
                onChange={(e) => replace(at, { ...button, label: e.target.value })}
              />
              <div className="min-w-0 flex-1">
                <CommandStep
                  step={commandOf(button)}
                  devices={devices}
                  variables={variables}
                  singleTarget
                  withTurnOff={false}
                  autoOpen={false}
                  onChange={(picked) => {
                    const next = buttonFromCommand(button, picked)
                    setRefused(next === null ? at : null)
                    if (next !== null) replace(at, next)
                  }}
                />
              </div>
              <IconButton
                variant="ghost"
                size="sm"
                icon={Trash2}
                data-testid={`notify-button-remove-${id}`}
                aria-label={t('automation.notify.removeButton', 'Remove button {{label}}', {
                  label: button.label,
                })}
                onClick={() => remove(at)}
              />
            </div>
            {refused === at && (
              <p className="text-xs text-danger" data-testid={`notify-button-refused-${id}`}>
                {t(
                  'automation.notify.buttonNeedsValue',
                  'That command needs a value, which a button cannot carry. Pick one that runs as it is.',
                )}
              </p>
            )}
          </div>
        )
      })}
      {rows.length < NC_DEVICE_COMMAND_BUTTONS_MAX && (
        <Button
          variant="outline"
          size="sm"
          data-testid={`notify-button-add-${String(index)}`}
          onClick={() => onChange([...rows, EMPTY_BUTTON])}
        >
          <Plus className="h-4 w-4" />
          {t('automation.notify.addButton', 'Add button')}
        </Button>
      )}
      <span className="block text-xs text-foreground-subtle">
        {t(
          'automation.notify.buttonsHint',
          'A tap on a button runs its command on the device. Up to {{max}}; a target that shows no buttons sends the notification without them.',
          { max: NC_DEVICE_COMMAND_BUTTONS_MAX },
        )}
      </span>
    </div>
  )
}
