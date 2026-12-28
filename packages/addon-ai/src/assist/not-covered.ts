/**
 * not-covered — what a person asks the chat for and no function does (planning#1691). The model says so
 * through a function of its own, answered here: nothing is read and the hub is not asked. What is kept is
 * one log line with the KIND, from this closed list: never the person's words, a name or who asked.
 */
import type { LlmFunction } from '../client/llm-client.js'

interface NotCovered {
  /** For the model: what belongs to it. */
  readonly what: string
  /** Where in the app it is done. */
  readonly where: string
}

const DEVICE = 'on the page of that device'
const CAMERA = 'on the page of that camera, in Cameras'

export const NOT_COVERED_KINDS = [
  'siren',
  'lock',
  'alarm',
  'door_or_gate',
  'valve_or_water',
  'light_details',
  'climate_details',
  'media',
  'appliance',
  'camera_live',
  'camera_control',
  'recordings',
  'past_data',
  'calendar_change',
  'notifications',
  'automations',
  'settings',
  'other',
] as const
export type NotCoveredKind = (typeof NOT_COVERED_KINDS)[number]

export const NOT_COVERED: Readonly<Record<NotCoveredKind, NotCovered>> = {
  siren: { what: 'sound or silence a siren', where: DEVICE },
  lock: { what: 'lock or unlock', where: DEVICE },
  alarm: { what: 'arm or disarm the alarm', where: DEVICE },
  door_or_gate: { what: 'open or close a door, a gate or a garage door', where: DEVICE },
  valve_or_water: { what: 'a valve, watering or a water heater', where: DEVICE },
  light_details: { what: 'brightness or colour of a light', where: DEVICE },
  climate_details: { what: 'mode or fan of a climate device', where: DEVICE },
  media: { what: 'a TV, a speaker, music', where: DEVICE },
  appliance: { what: 'a vacuum, a washing machine or another appliance', where: DEVICE },
  camera_live: { what: 'live video, or talking through a camera', where: CAMERA },
  camera_control: { what: 'move a camera, or turn one of its functions on or off', where: CAMERA },
  recordings: { what: 'recorded video, or a picture of an earlier moment', where: CAMERA },
  past_data: { what: 'readings of another day', where: DEVICE },
  calendar_change: { what: 'add or change a calendar event', where: 'in the calendar' },
  notifications: { what: 'notifications: rules, mute, sending one', where: 'in Notifications' },
  automations: { what: 'create or change an automation or a schedule', where: 'in Automations' },
  settings: { what: 'add a device, rename, people, settings', where: 'in Settings' },
  other: { what: 'anything else of the home or the app', where: 'in the app, by hand' },
}

export const NOT_COVERED_FUNCTION: LlmFunction = {
  name: 'not_covered',
  description: `Say that the person asks something of the home or of this app that none of your other functions does. It changes nothing. Kinds: ${NOT_COVERED_KINDS.map((kind) => `${kind} = ${NOT_COVERED[kind].what}`).join('; ')}.`,
  inputSchema: {
    type: 'object',
    properties: { kind: { type: 'string', enum: [...NOT_COVERED_KINDS] } },
    required: ['kind'],
    additionalProperties: false,
  },
}

/** A word that is not on the list is the model's own, and is not kept. */
export function notCoveredKind(input: unknown): NotCoveredKind {
  const kind: unknown =
    typeof input === 'object' && input !== null ? Reflect.get(input, 'kind') : undefined
  return NOT_COVERED_KINDS.find((known) => known === kind) ?? 'other'
}

export const notCoveredText = (kind: NotCoveredKind): string =>
  `This cannot be done from the chat. The person does it ${NOT_COVERED[kind].where}. Say both plainly in one or two sentences. Name no other page, section or menu of the app. Do not offer to do it, and do not ask whether you should.`
