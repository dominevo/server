/**
 * A command of a tile as the hub takes it, and the words of what came of it. Pure: each client sends
 * it with its own connection and translates the keys with its own catalogue.
 */
import {
  type DeviceTile,
  deviceTilesCapability,
  type TileConfirm,
  type TileRunRefusal,
} from '@dominevo/types'
import type { z } from 'zod'
import type { TileAsk } from './tile-ask'

type RunInput = z.input<typeof deviceTilesCapability.methods.run.input>
type ControlInput = z.input<typeof deviceTilesCapability.methods.runControl.input>

export type TileCommandInput =
  | { readonly method: 'run'; readonly input: RunInput }
  | { readonly method: 'runControl'; readonly input: ControlInput }

/** With the authority the tile names, which is not always the device it was asked for. */
export function commandInput(
  tile: DeviceTile,
  { command, value }: TileAsk,
  locale: RunInput['locale'],
): TileCommandInput {
  const { choiceFrom, ref, authority } = tile
  const common = { locale, ...(choiceFrom !== undefined && { choiceFrom }) }
  if (command.via === 'run') {
    const input = { ...common, deviceId: authority, ref, action: command.action }
    return { method: 'run', input: { ...input, ...(value !== undefined && { value }) } }
  }
  const given = value ?? command.operand
  const deviceId = ref.kind === 'device' ? ref.deviceId : authority
  const input = { ...common, deviceId, controlId: command.control }
  return {
    method: 'runControl',
    input: { ...input, ...(given !== undefined && { value: given }) },
  }
}

/** Why the hub did not run it, under the client's own prefix. */
export const REFUSAL_KEY: Readonly<Record<TileRunRefusal, string>> = {
  'not-linked': 'refused.noAccess',
  'no-access': 'refused.noAccess',
  'phone-locked': 'refused.phoneLocked',
  stale: 'refused.stale',
  'invalid-value': 'refused.invalidValue',
  unavailable: 'refused.unavailable',
  'outside-schedule': 'refused.outsideSchedule',
  'changed-meanwhile': 'refused.changedMeanwhile',
  'open-devices': 'refused.openDevices',
}

/** The question asked before a command, under the client's own prefix. */
export const CONFIRM_KEY: Readonly<Record<TileConfirm | 'action', string>> = {
  action: 'confirm.action',
  unlock: 'confirm.unlock',
  disarm: 'confirm.disarm',
  'garage-open': 'confirm.garageOpen',
  'garage-close': 'confirm.garageClose',
  siren: 'confirm.siren',
}

/** How long a stepper waits for the next press: only the last number is sent. */
export const STEP_WAIT_MS = 400

export const steppedTo = (from: number, by: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round((from + by) * 100) / 100))
