/**
 * A remote button's binding keeps its own wire (`{ kind: 'cap', deviceId, cap,
 * method, args }`, `RemoteBindingActionSchema`); the command editor speaks the
 * automation step (`{ kind: 'command', target, actionId, args }`). These two
 * functions translate at the editor's edge, through the vocabulary index.
 */
import {
  findVocabAction,
  onForCeilingSeconds,
  timedTurnOnCall,
  vocabActionIdFor,
  vocabCall,
} from '@dominevo/types'
import type { RemoteBindingAction } from '@dominevo/types'
import type { CommandStep } from '../../pages/build/flow/command-vocab'

const RUN_UNIT_SECONDS: Readonly<Record<string, number>> = { s: 1, min: 60 }

/**
 * The time of a binding that turns a device on for a while, in seconds. A button saved before
 * D1315 calls `runFor`, which still works; it reads as the same command.
 */
function timedSecondsOf({ cap, method, args }: RemoteBindingAction): number | null {
  if (cap !== 'timed-run') return null
  const amount = method === 'turnOnFor' ? args?.['seconds'] : args?.['duration']
  const unit = method === 'turnOnFor' ? 's' : method === 'runFor' ? args?.['unit'] : undefined
  const each = typeof unit === 'string' ? RUN_UNIT_SECONDS[unit] : undefined
  return typeof amount === 'number' && each !== undefined ? amount * each : null
}

/** The binding as a command step; an unpicked or unknown command is an empty one. */
export function commandOfBinding(action: RemoteBindingAction): CommandStep {
  const target: CommandStep['target'] = {
    kind: 'devices',
    ids: action.deviceId > 0 ? [action.deviceId] : [],
  }
  const seconds = timedSecondsOf(action)
  if (seconds !== null) {
    return { kind: 'command', target, actionId: 'switch.on', onFor: { seconds } }
  }
  const actionId =
    action.cap === '' ? undefined : vocabActionIdFor(action.cap, action.method, action.args)
  const baked = actionId === undefined ? {} : (findVocabAction(actionId)?.action.args ?? {})
  const open = Object.fromEntries(
    Object.entries(action.args ?? {}).filter(([key]) => !(key in baked)),
  )
  return {
    kind: 'command',
    target,
    actionId: actionId ?? '',
    ...(Object.keys(open).length === 0 ? {} : { args: open }),
    ...(action.argUnits === undefined ? {} : { argUnits: action.argUnits }),
  }
}

/** The command step as a binding; null when it is not aimed at exactly one device. */
export function bindingOfCommand(step: CommandStep): RemoteBindingAction | null {
  if (step.target.kind !== 'devices' || step.target.ids.length !== 1) return null
  const deviceId = step.target.ids[0]
  // A step whose action is not chosen yet is no binding: nothing to translate, nothing to throw.
  if (deviceId === undefined || findVocabAction(step.actionId) === undefined) return null
  const call =
    step.onFor === undefined
      ? vocabCall(step.actionId, step.args)
      : timedTurnOnCall(onForCeilingSeconds(step.onFor))
  return {
    kind: 'cap',
    deviceId,
    cap: call.cap,
    method: call.method,
    ...(Object.keys(call.args).length === 0 ? {} : { args: { ...call.args } }),
    ...(step.argUnits === undefined ? {} : { argUnits: step.argUnits }),
  }
}
