/**
 * May this comparison on a service value be saved? Asked by whoever stores one (an automation, a
 * scheduler, an action, a notification rule), of the same door that will read it.
 *
 * What the hub KNOWS to be wrong is refused. What could not be asked (an addon that is starting) is
 * `unchecked`, never "is not there" (D315): the condition is then saved, and is not known until the
 * service answers.
 */

import type { AutomationConditionOperator } from '../automation/when.js'
import type { ServiceCatalog, ServiceItemsAnswer } from '../capabilities/services.cap.js'
import { baseUnitOf } from '../units/quantity.js'
import { isQuantityValue, type QuantityValue } from '../units/quantity-input.js'
import { argsFit } from './args.js'
import type { ServiceDescriptor, ServiceValueDescriptor } from './describe.js'
import type { ServiceValueRef } from './refs.js'

/** What a service value is compared to; a {@link QuantityValue} is the form that is written, never stored. */
export type ServiceExpected =
  | string
  | number
  | boolean
  | readonly (string | number)[]
  | QuantityValue

export interface ServiceComparison {
  readonly ref: ServiceValueRef
  readonly operator: AutomationConditionOperator
  readonly value: ServiceExpected
}

/** The two questions a check asks the services door, as the one who will read the value. */
export interface ServiceCheckDoor {
  readonly describe: () => Promise<Pick<ServiceCatalog, 'services' | 'complete'>>
  readonly listItems: (service: string) => Promise<ServiceItemsAnswer>
}

export type ServiceCheck =
  | { readonly status: 'ok' }
  | { readonly status: 'refused'; readonly problem: string }
  | { readonly status: 'unchecked'; readonly reason: string }

/** The comparisons a value of each kind takes: what an editor offers, and what a save accepts. */
export const SERVICE_OPERATORS: Readonly<
  Record<ServiceValueDescriptor['kind'], readonly AutomationConditionOperator[]>
> = {
  number: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in'],
  boolean: ['eq', 'ne'],
  enum: ['eq', 'ne', 'in'],
  text: ['eq', 'ne', 'contains', 'in'],
}

function comparisonProblem(
  { operator, value }: ServiceComparison,
  declared: ServiceValueDescriptor,
): string | null {
  if (isQuantityValue(value)) {
    const unit = declared.quantity === null ? null : baseUnitOf(declared.quantity)
    return `"${declared.label}" is compared to a number in ${unit ?? 'no unit'}, and this one was not converted`
  }
  if (!SERVICE_OPERATORS[declared.kind].includes(operator)) {
    return `"${declared.label}" cannot be compared with "${operator}"`
  }
  if ((operator === 'in') !== Array.isArray(value)) {
    return operator === 'in' ? '"in" takes a list of values' : 'only "in" takes a list of values'
  }
  const given: readonly unknown[] = Array.isArray(value) ? value : [value]
  if (given.length === 0) return 'the list of values is empty'
  const type = declared.kind === 'enum' || declared.kind === 'text' ? 'string' : declared.kind
  if (given.some((one) => typeof one !== type)) return `"${declared.label}" is a ${declared.kind}`
  const offered = declared.enumValues
  const stranger = given.find(
    (one) => offered !== undefined && !offered.some((choice) => choice.value === one),
  )
  return stranger === undefined ? null : `"${declared.label}" is never "${String(stranger)}"`
}

function partProblem(comparison: ServiceComparison, service: ServiceDescriptor): string | null {
  const { ref } = comparison
  const declared = service.values.find((value) => value.id === ref.value)
  if (declared === undefined) return `the service "${service.name}" has no value "${ref.value}"`
  if (!argsFit(declared.args, ref.args ?? {})) {
    return `"${declared.label}" does not take these arguments`
  }
  if (service.itemNoun === null && ref.item !== undefined) {
    return `the service "${service.name}" has nothing to choose from`
  }
  if (service.itemNoun !== null && ref.item === undefined && !service.allItems) {
    return `choose which ${service.itemNoun} of "${service.name}"`
  }
  return comparisonProblem(comparison, declared)
}

/** Judge every comparison; the first refusal wins, and is a sentence a person can act on. */
export async function checkServiceComparisons(
  comparisons: readonly ServiceComparison[],
  door: ServiceCheckDoor,
): Promise<ServiceCheck> {
  if (comparisons.length === 0) return { status: 'ok' }
  let known: Awaited<ReturnType<ServiceCheckDoor['describe']>>
  try {
    known = await door.describe()
  } catch (error) {
    return { status: 'unchecked', reason: error instanceof Error ? error.message : String(error) }
  }
  let unchecked: string | null = null
  const items = new Map<string, ServiceItemsAnswer>()
  for (const comparison of comparisons) {
    const { ref } = comparison
    const service = known.services.find((candidate) => candidate.id === ref.service)
    if (service === undefined) {
      if (known.complete) {
        return { status: 'refused', problem: `there is no service "${ref.service}"` }
      }
      unchecked = `the service "${ref.service}" does not answer now`
      continue
    }
    const problem = partProblem(comparison, service)
    if (problem !== null) return { status: 'refused', problem }
    if (ref.item === undefined) continue
    let listed = items.get(service.id)
    if (listed === undefined) {
      listed = await door
        .listItems(service.id)
        .catch((): ServiceItemsAnswer => ({ items: null, reason: 'read-failed' }))
      items.set(service.id, listed)
    }
    if (listed.items === null) {
      unchecked = `the ${service.itemNoun ?? 'item'} of "${service.name}" could not be read`
    } else if (!listed.items.some((item) => item.id === ref.item)) {
      return {
        status: 'refused',
        problem: `the ${service.itemNoun ?? 'item'} chosen for "${service.name}" is not there any more, or cannot be used here`,
      }
    }
  }
  return unchecked === null ? { status: 'ok' } : { status: 'unchecked', reason: unchecked }
}
