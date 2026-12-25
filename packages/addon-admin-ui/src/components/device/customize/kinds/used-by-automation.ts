/**
 * "Used by" for the automations that name a device: the trigger, a condition
 * or an action target of a stored recipe. Read from the recipe literal every
 * block already carries, so no server call is added. A linked trigger is the
 * storage of a Customize link and is already a row of the "Triggered by" or
 * "Controls" section: it is left out here, and so is a composition block.
 * Nothing here is removable: an automation is edited in its own editor.
 *
 * What is found: the device named by id in a trigger or condition leaf, in a
 * `command` or `repeat` forEach target of `devices`, and in an `expression`
 * leaf's `global` binding (addressed by stableId + addonId, never by id).
 * What is NOT found, because it is resolved only when the automation runs: a
 * `domain` target (deviceType / areaId), a `var` target, and an `action` step,
 * which carries its own target inside the Action entry it runs.
 */
import {
  type AutomationAction,
  type AutomationLeaf,
  type AutomationRecipe,
  coreBlockComposition,
  forEachLeaf,
  isEventLeaf,
  nestedStepsOf,
  readRecipeLiteral,
  stepConditionsOf,
} from '@dominevo/types'
import { isListedAutomation } from '../../../../pages/build/automation/recipe-from-code'
import type { UsedByEntry } from './used-by-model'

export type AutomationRole = 'trigger' | 'condition' | 'action'

const ROLE_ORDER: readonly AutomationRole[] = ['trigger', 'condition', 'action']

/** A stored block as far as this read goes. */
export interface StoredAutomationBlock {
  readonly id: string
  readonly name: string
  readonly code: string
}

export function automationUsageKey(blockId: string): string {
  return `automation:${blockId}`
}

function leafDeviceIds(leaf: AutomationLeaf): readonly number[] {
  switch (leaf.kind) {
    case 'detection':
    case 'stationary':
      return leaf.deviceIds
    case 'device-event':
    case 'audio':
      return leaf.deviceId === undefined ? [] : [leaf.deviceId]
    case 'device-becomes':
    case 'device-fired':
    case 'device-fault-raised':
    case 'device-is':
    case 'device-fault-is':
    case 'stationary-present':
      return [leaf.deviceId]
    default:
      return []
  }
}

/** The address an expression binding reads a device by. */
export interface DeviceAddress {
  readonly id: number
  readonly addonId: string
  readonly stableId: string
}

function expressionReads(leaf: AutomationLeaf, device: DeviceAddress): boolean {
  if (leaf.kind !== 'expression') return false
  return Object.values(leaf.bindings).some(
    (binding) =>
      binding.kind === 'global' &&
      binding.sourceStableId === device.stableId &&
      (binding.addonId === undefined || binding.addonId === device.addonId),
  )
}

function leafNames(leaf: AutomationLeaf, device: DeviceAddress): boolean {
  return leafDeviceIds(leaf).includes(device.id) || expressionReads(leaf, device)
}

function stepActsOn(step: AutomationAction, deviceId: number): boolean {
  if (step.kind === 'command') {
    return step.target.kind === 'devices' && step.target.ids.includes(deviceId)
  }
  if (step.kind === 'repeat') {
    return step.loop.by === 'forEach' && step.loop.target.ids.includes(deviceId)
  }
  return false
}

/** The places of a recipe that name this device, in the order trigger, condition, action. */
export function automationRolesOf(
  recipe: AutomationRecipe,
  device: DeviceAddress,
): readonly AutomationRole[] {
  const deviceId = device.id
  const found = new Set<AutomationRole>()
  forEachLeaf(recipe.when, (leaf) => {
    if (leafNames(leaf, device)) {
      found.add(isEventLeaf(leaf) ? 'trigger' : 'condition')
    }
  })
  const steps: readonly AutomationAction[] = recipe.actions.flatMap((step) => [
    step,
    ...nestedStepsOf(step),
  ])
  for (const step of steps) {
    if (stepActsOn(step, deviceId)) found.add('action')
    for (const ref of stepConditionsOf(step)) {
      forEachLeaf(ref.when, (leaf) => {
        if (leafNames(leaf, device)) found.add('condition')
      })
    }
  }
  return ROLE_ORDER.filter((role) => found.has(role))
}

export interface AutomationUsage {
  readonly entries: readonly UsedByEntry[]
  /** Names of listed automations whose recipe could not be read: they may or may not use the device. */
  readonly unreadable: readonly string[]
}

/** One line per listed automation that names the device; an unreadable recipe is reported, never dropped. */
export function automationEntries(
  device: DeviceAddress,
  blocks: readonly StoredAutomationBlock[],
  roleLabel: (role: AutomationRole) => string,
): AutomationUsage {
  const entries: UsedByEntry[] = []
  const unreadable: string[] = []
  for (const block of blocks) {
    if (!isListedAutomation(block.code)) continue
    const read = readRecipeLiteral(block.code)
    if (read.status !== 'recipe') {
      unreadable.push(block.name)
      continue
    }
    const roles = automationRolesOf(read.recipe, device)
    if (roles.length === 0) continue
    entries.push({
      key: automationUsageKey(block.id),
      kind: 'automation',
      blockId: block.id,
      ownerName: block.name,
      detail: roles.map(roleLabel).join(', '),
    })
  }
  return { entries, unreadable }
}
