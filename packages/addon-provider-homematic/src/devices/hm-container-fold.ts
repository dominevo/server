import {
  automaticControlFold,
  type ContainerControlRules,
  type ContainerFoldDeclaration,
  controlForms,
  type DeviceForm,
  DeviceRole,
  sameControls,
} from '@dominevo/types'
import { z } from 'zod'
import {
  deviceTypeOfActuatorKind,
  type HmActuatorFacts,
  hmActuatorKindSchema,
} from './hm-actuator-behavior.js'
import { channelIndexFromAddress } from './hm-cold-start.js'
import type { HmEntitySpec } from './hm-entity-spec.js'

/**
 * One actuator a container is made of, as the container PERSISTS it (planning#1445). The
 * fold needs these facts after the actuator child is gone, so they live on the container's
 * own config, written from the live device while the child still exists.
 */
export const hmActuatorFactSchema = z.object({
  /** The accessory key (`act-<channel>`): the fold's `primaryChildKey`. */
  key: z.string().min(1),
  channel: z.string().min(1),
  kind: hmActuatorKindSchema,
  /** Carries `battery` when this actuator hosts the device's battery cap. */
  capabilities: z.array(z.string()).default([]),
  role: z.enum(DeviceRole).optional(),
})

export type HmActuatorFact = z.infer<typeof hmActuatorFactSchema>

const ACTUATOR_KEY_PREFIX = 'act-'

/** The actuator facts of a derived spec list, in spec order. */
export function hmActuatorFactsOf(specs: readonly HmEntitySpec[]): readonly HmActuatorFact[] {
  const out: HmActuatorFact[] = []
  for (const spec of specs) {
    if (!spec.key.startsWith(ACTUATOR_KEY_PREFIX)) continue
    const parsed = hmActuatorFactSchema.safeParse({
      key: spec.key,
      channel: spec.config['channel'],
      kind: spec.config['kind'],
      capabilities: spec.capabilities,
      ...(spec.role !== null ? { role: spec.role } : {}),
    })
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

const HM_CONTROLS: ContainerControlRules<HmActuatorFact> = {
  typeOf: (fact) => deviceTypeOfActuatorKind(fact.kind),
  same: (a, b) =>
    a.channel === b.channel &&
    a.kind === b.kind &&
    a.role === b.role &&
    a.capabilities.length === b.capabilities.length &&
    a.capabilities.every((cap, index) => cap === b.capabilities[index]),
}

/** Two fact lists describe the same actuator set (order-insensitive). */
export function sameActuatorFacts(
  a: readonly HmActuatorFact[],
  b: readonly HmActuatorFact[],
): boolean {
  return sameControls(a, b, HM_CONTROLS.same)
}

/**
 * The fold a container declares, or null. It is declared only when the actuator set is
 * CERTAIN: persisted, the live device is read, the two agree, and it is exactly ONE actuator.
 * Two actuators, none (buttons only) or an unconfirmed set stay a container.
 */
export function certainFold(
  persisted: readonly HmActuatorFact[] | undefined,
  live: readonly HmActuatorFact[] | null,
): ContainerFoldDeclaration | null {
  if (persisted === undefined || live === null) return null
  if (!sameActuatorFacts(persisted, live)) return null
  return automaticControlFold(persisted, HM_CONTROLS)
}

/**
 * The forms the device can take: one per persisted actuator. Several are told apart by their
 * channel. Built from stored facts only, so a gateway that is away does not withdraw them.
 */
export function formsOfActuators(facts: readonly HmActuatorFact[]): readonly DeviceForm[] {
  return controlForms(
    facts,
    HM_CONTROLS.typeOf,
    (fact) => `channel ${channelIndexFromAddress(fact.channel) ?? fact.channel}`,
  )
}

/** The facts the behaviour mounts, for the actuator the stored fold absorbed (null when it is gone). */
export function foldedActuatorOf(
  address: string,
  persisted: readonly HmActuatorFact[] | undefined,
  primaryChildKey: string | undefined,
): { readonly fact: HmActuatorFact; readonly facts: HmActuatorFacts } | null {
  const fact = persisted?.find((candidate) => candidate.key === primaryChildKey)
  if (fact === undefined) return null
  return {
    fact,
    facts: { address, channel: fact.channel, kind: fact.kind, capabilities: fact.capabilities },
  }
}
