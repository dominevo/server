/**
 * Automation templates shipped with Dominevo (#527). They are read-only records
 * of the template store: `template.list` returns them beside the operator's
 * own, under `builtin:` ids, and an update or delete of one is refused. They
 * are code, not seeded rows, so a new release changes them without a
 * migration and nothing an operator saved is ever overwritten.
 */

import { ON_FOR_MAX_SECONDS } from '../automation/on-for.js'
import {
  AUTOMATION_TEMPLATE_VERSION,
  type AutomationTemplatePayload,
  type TemplateGateBinding,
  type TemplateScalarInput,
} from './automation-template.js'
import {
  LINKED_TRIGGER_AREA_EMPTY_INPUT,
  LINKED_TRIGGER_CONDITION_INPUT,
  LINKED_TRIGGER_ON_FOR_INPUT,
  LINKED_TRIGGER_SOURCE_ENDS_INPUT,
  LINKED_TRIGGER_SOURCES_MAX,
  LINKED_TRIGGER_TARGET_INPUT,
  LINKED_TRIGGER_TEMPLATE_ID,
} from './linked-trigger.js'

export const BUILTIN_TEMPLATE_ID_PREFIX = 'builtin:'

export interface BuiltinAutomationTemplate {
  readonly id: string
  readonly name: string
  readonly payload: AutomationTemplatePayload
}

/** The optional limit a built-in ends with: no value, no limit. */
const conditionInput: TemplateScalarInput = {
  kind: 'condition',
  key: LINKED_TRIGGER_CONDITION_INPUT,
  label: 'Only when',
  description: 'Limit the automation to while a condition holds: time, device states, and any mix.',
  optional: true,
}
/** Declared last: it moves the tree the other bindings write into one level down. */
const conditionGate: TemplateGateBinding = {
  kind: 'gate',
  input: LINKED_TRIGGER_CONDITION_INPUT,
  path: ['when'],
}

/**
 * D1086: a device is commanded when other devices fire an event. Shown on the
 * commanded device's Customize tab; see `linked-trigger.ts` for the typed
 * parameters. Queued, so two quick presses are two toggles. With a duration the
 * one step is "turn on, off after a time": the off is kept outside the run.
 *
 * It replaces the retired `builtin:motion-light` ("motion → light, off after a
 * delay"): a motion source with "on for". An automation made from the retired
 * built-in keeps running its stored body and is listed with its template missing.
 */
const linkedTrigger: BuiltinAutomationTemplate = {
  id: LINKED_TRIGGER_TEMPLATE_ID,
  name: 'Linked trigger',
  payload: {
    version: AUTOMATION_TEMPLATE_VERSION,
    description:
      'Sends one device a vocabulary action (a switch on for a time, a button press, a fan oscillating, a brightness level) when a device fires an event, reports a state or a camera detects a class.',
    body: {
      when: { kind: 'any', children: [] },
      actions: [{ kind: 'command' }],
      runMode: { mode: 'queued', max: 5 },
    },
    inputs: [
      {
        kind: 'device',
        key: LINKED_TRIGGER_TARGET_INPUT,
        label: 'Device to command',
      },
      {
        kind: 'action',
        key: 'action',
        label: 'Action',
        deviceInput: LINKED_TRIGGER_TARGET_INPUT,
      },
      {
        kind: 'entries',
        key: 'when',
        label: 'When',
        entry: 'trigger',
        allow: ['device-fired', 'device-event', 'device-becomes', 'detection', 'audio'],
        maxItems: LINKED_TRIGGER_SOURCES_MAX,
      },
      {
        kind: 'duration',
        key: LINKED_TRIGGER_ON_FOR_INPUT,
        label: 'Turn off after (seconds)',
        description:
          'With a turn-on action: turned on only if it is off, and off again after this long. A new event restarts the time.',
        min: 1,
        max: ON_FOR_MAX_SECONDS,
        optional: true,
      },
      {
        kind: 'boolean',
        key: LINKED_TRIGGER_AREA_EMPTY_INPUT,
        label: 'Count the time from when the area is empty',
        description:
          'When an area of a camera starts it: it stays on while somebody is there, and goes off this long after the area is empty.',
        optional: true,
      },
      {
        kind: 'boolean',
        key: LINKED_TRIGGER_SOURCE_ENDS_INPUT,
        label: 'Count the time from when the source ends',
        description:
          'When a two-state reading starts it (motion, a door, presence): it stays on while the reading lasts, and goes off this long after it is back at rest.',
        optional: true,
      },
      conditionInput,
    ],
    bindings: [
      {
        kind: 'value',
        input: LINKED_TRIGGER_TARGET_INPUT,
        path: ['actions', 0, 'target'],
        as: 'target',
      },
      { kind: 'value', input: 'action', path: ['actions', 0] },
      { kind: 'entries', input: 'when', path: ['when', 'children'] },
      {
        kind: 'value',
        input: LINKED_TRIGGER_ON_FOR_INPUT,
        path: ['actions', 0, 'onFor', 'seconds'],
      },
      {
        kind: 'value',
        input: LINKED_TRIGGER_AREA_EMPTY_INPUT,
        path: ['actions', 0, 'onFor', 'whenAreaEmpty'],
      },
      {
        kind: 'value',
        input: LINKED_TRIGGER_SOURCE_ENDS_INPUT,
        path: ['actions', 0, 'onFor', 'whenSourceEnds'],
      },
      conditionGate,
    ],
  },
}

export const BUILTIN_AUTOMATION_TEMPLATES: readonly BuiltinAutomationTemplate[] = [linkedTrigger]

export function isBuiltinTemplateId(id: string): boolean {
  return id.startsWith(BUILTIN_TEMPLATE_ID_PREFIX)
}

export function builtinAutomationTemplate(id: string): BuiltinAutomationTemplate | undefined {
  return BUILTIN_AUTOMATION_TEMPLATES.find((t) => t.id === id)
}
