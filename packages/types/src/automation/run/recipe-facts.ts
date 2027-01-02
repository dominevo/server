/** What a recipe needs from its runtime, read once when it starts. */

import { onForCeilingSeconds } from '../on-for.js'
import { hasHoldLeaves, hasTimeLeaves } from '../condition-eval.js'
import type { ServiceValueRef } from '../../service/refs.js'
import {
  type AutomationAction,
  type AutomationRecipe,
  type AutomationRunMode,
  DEFAULT_TRACE_KEEP,
  nestedStepsOf,
  stepConditionsOf,
} from '../recipe.js'
import { serviceRefKey } from '../service-values.js'
import { twoStateSourceOf, type WatchedSource } from '../source-ends.js'
import {
  type AutomationEventLeaf,
  type AutomationWhen,
  forEachLeaf,
  hasEventLeaves,
  isEventLeaf,
  serviceLeavesOf,
} from '../when.js'

/** A step's condition that carries a `for`: it keeps its own mirror and clocks. */
export interface GuardHoldTree {
  readonly path: string
  readonly when: AutomationWhen
}

export interface EventLeafSite {
  readonly leaf: AutomationEventLeaf
  readonly path: string
}

export interface RecipeFacts {
  readonly runMode: AutomationRunMode
  readonly keepTraces: number
  /** No event leaf: the automation fires when the tree goes false → true, never because it was already true. */
  readonly stateOnly: boolean
  /** A step acts on a whole domain: only then are the registry events listened to. */
  readonly hasDomainTarget: boolean
  /** A state leaf of the tree carries a `for`: its clock is fed on every mirror update. */
  readonly hasHold: boolean
  /** A `time-is` leaf (in the tree or a guard) reads the site clock. */
  readonly hasTime: boolean
  readonly hasWaitUntil: boolean
  /** A command step holds its device on for a time. */
  readonly hasOnFor: boolean
  /** The longest time a step holds a device on for (ms); null: no step does. */
  readonly longestOnForMs: number | null
  /** The longest wait of the steps that hold until their area is empty (ms); null: no step does. */
  readonly areaWaitMs: number | null
  /** The longest wait of the steps that hold until their source is back at rest (ms); null: no step does. */
  readonly sourceWaitMs: number | null
  /** The two-state readings that start the automation: what such a hold waits on. */
  readonly restSources: readonly WatchedSource[]
  readonly guardHoldTrees: readonly GuardHoldTree[]
  /** Every service value the recipe names, a step's condition included. */
  readonly serviceRefs: readonly ServiceValueRef[]
  readonly eventLeaves: readonly EventLeafSite[]
}

function elseStepsOf(action: AutomationAction): readonly AutomationAction[] {
  return action.kind === 'wait' || action.kind === 'command' ? (action.else ?? []) : []
}

function eventLeavesOf(when: AutomationWhen): readonly EventLeafSite[] {
  const found: EventLeafSite[] = []
  forEachLeaf(when, (leaf, path) => {
    if (isEventLeaf(leaf)) found.push({ leaf, path })
  })
  return found
}

function serviceRefsOf(trees: readonly AutomationWhen[]): readonly ServiceValueRef[] {
  const byKey = new Map(
    trees.flatMap((when) =>
      serviceLeavesOf(when).map(({ ref }): [string, ServiceValueRef] => [serviceRefKey(ref), ref]),
    ),
  )
  return [...byKey.values()]
}

function longest(times: readonly number[]): number | null {
  return times.length === 0 ? null : Math.max(...times)
}

export function recipeFactsOf(recipe: AutomationRecipe): RecipeFacts {
  const conditions = recipe.actions.flatMap((action, i) =>
    stepConditionsOf(action).map(({ path, when }) => ({ path: `actions.${i}.${path}`, when })),
  )
  const steps = recipe.actions.flatMap((a) => [a, ...nestedStepsOf(a)])
  const eventLeaves = eventLeavesOf(recipe.when)
  const holds = steps.flatMap((a) => (a.kind === 'command' && a.onFor ? [a.onFor] : []))
  return {
    runMode: recipe.runMode ?? { mode: 'single' },
    keepTraces: recipe.keepTraces ?? DEFAULT_TRACE_KEEP,
    stateOnly: !hasEventLeaves(recipe.when),
    hasDomainTarget: [...steps, ...recipe.actions.flatMap(elseStepsOf)].some(
      (a) => a.kind === 'command' && a.target.kind === 'domain',
    ),
    hasHold: hasHoldLeaves(recipe.when),
    hasTime: hasTimeLeaves(recipe.when) || conditions.some(({ when }) => hasTimeLeaves(when)),
    hasWaitUntil: steps.some((a) => a.kind === 'wait-until'),
    hasOnFor: holds.length > 0,
    longestOnForMs: longest(holds.map((h) => onForCeilingSeconds(h) * 1000)),
    areaWaitMs: longest(
      holds.flatMap((h) => (h.whenAreaEmpty === true ? [onForCeilingSeconds(h) * 1000] : [])),
    ),
    sourceWaitMs: longest(
      holds.flatMap((h) => (h.whenSourceEnds === true ? [onForCeilingSeconds(h) * 1000] : [])),
    ),
    restSources: eventLeaves.flatMap(({ leaf }) => {
      const source = twoStateSourceOf(leaf)
      return source === null ? [] : [source]
    }),
    guardHoldTrees: conditions.filter(({ when }) => hasHoldLeaves(when)),
    serviceRefs: serviceRefsOf([recipe.when, ...conditions.map(({ when }) => when)]),
    eventLeaves,
  }
}
