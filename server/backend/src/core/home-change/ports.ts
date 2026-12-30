/**
 * What `home-change` is made of (planning#1665). In the hub each read and each command is the CALLER's
 * own call of the method that owns it; a spec and the benchmark put a made-up home behind the same slice.
 */
import type { ActionEntry, CatalogLang } from '@dominevo/types'
import type { HomeReads } from '../home-read/ports.js'

/** What a device IS, as the hub knows it: decides what is protected, and is never shown. */
export interface DeviceFacts {
  readonly type: string
  readonly role: string | null
  /** For one whose role does not say what it moves. */
  readonly name: string
  readonly room: string | null
  /** The name of the device it is a part of. */
  readonly parentName: string | null
  /** The name and the room of the part it took the place of, when it is a device that did. */
  readonly alsoCalled: readonly string[]
}
export type FactsOf = ReadonlyMap<number, DeviceFacts>

/** The commands a confirmed change may make: this list and nothing beside it. */
export const CHANGE_METHODS = [
  'switch.setState',
  'cover.open',
  'cover.close',
  'cover.setPosition',
  'climateControl.setTarget',
  'scriptRunner.run',
  'automationControl.trigger',
  'actions.run',
] as const
export type ChangeMethod = (typeof CHANGE_METHODS)[number]

export interface ChangeCall {
  readonly method: ChangeMethod
  readonly input: Readonly<Record<string, string | number | boolean>>
}

/** One call a confirmed change makes. */
export interface PlannedCall extends ChangeCall {
  /** What a person calls the thing. */
  readonly name: string
  readonly deviceId: number | null
  /** The steps of the Action as they were judged: others are not what was shown. */
  readonly steps?: string
}

/** An Action this person may run, and the camera it is reached through when they are no administrator. */
export interface RunnableAction {
  readonly action: Pick<ActionEntry, 'id' | 'name' | 'steps' | 'variables'>
  readonly cameraId: number | null
}

export interface ChangePorts {
  readonly reads: HomeReads
  /** The language this person is answered in. */
  readonly lang: CatalogLang
  /** The hub's own knowledge, whatever this person sees of it: a role they are not told still protects. */
  facts(deviceIds: readonly number[]): Promise<FactsOf>
  /** Whether this person may make the call, by the gate it passes when it is made. */
  may(call: ChangeCall): boolean
  /** `switch.getOptions`; `undefined` = it did not say. */
  switchOptions(deviceId: number): Promise<unknown>
  /** The Actions this person may run. */
  actions(): Promise<readonly RunnableAction[]>
  /** Makes the call as this person. */
  make(call: ChangeCall): Promise<void>
}
