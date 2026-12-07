/**
 * "Used by" for the automations that name a device: the trigger, a condition
 * or an action target of a stored recipe. Read from the recipe literal every
 * block already carries, so no server call is added. A linked trigger is the
 * storage of a Customize link and is already a "Trigger" line of the table
 * (`triggerEntries`): it is left out here, and so is a composition block.
 * Nothing here is removable: an automation is edited in its own editor.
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
  deviceId: number,
): readonly AutomationRole[] {
  const found = new Set<AutomationRole>()
  forEachLeaf(recipe.when, (leaf) => {
    if (leafDeviceIds(leaf).includes(deviceId)) {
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
        if (leafDeviceIds(leaf).includes(deviceId)) found.add('condition')
      })
    }
  }
  return ROLE_ORDER.filter((role) => found.has(role))
}

/** One line per listed automation that names the device; a block whose recipe cannot be read names nothing. */
export function automationEntries(
  deviceId: number,
  blocks: readonly StoredAutomationBlock[],
  roleLabel: (role: AutomationRole) => string,
): readonly UsedByEntry[] {
  return blocks.flatMap((block): readonly UsedByEntry[] => {
    if (!isListedAutomation(block.code)) return []
    const read = readRecipeLiteral(block.code)
    if (read.status !== 'recipe') return []
    const roles = automationRolesOf(read.recipe, deviceId)
    if (roles.length === 0) return []
    return [
      {
        key: automationUsageKey(block.id),
        kind: 'automation',
        blockId: block.id,
        ownerName: block.name,
        detail: roles.map(roleLabel).join(', '),
      },
    ]
  })
}
