/**
 * The edits of a comparison with a service value, for the row of an automation and the condition of
 * a notification rule. Which values, arguments, comparisons and words there are comes from what the
 * service declares: no service is known here by name.
 */
import type {
  AutomationConditionOperator,
  AutomationRecipe,
  ServiceArg,
  ServiceArgs,
  ServiceDescriptor,
  ServiceIsLeaf,
  ServiceItem,
  ServiceItemsAnswer,
  ServiceScalar,
  ServiceValueDescriptor,
  ServiceValueRef,
} from '@dominevo/types'
import {
  argsFit,
  SERVICE_OPERATORS,
  serviceLeavesOf,
  serviceRefKey,
  stepConditionsOf,
  unitsForQuantity,
} from '@dominevo/types'
import { toList, toScalar } from './ValueInput'

/** A stored comparison: a number is in the base unit, `unit` is the one the person picked. */
export interface ServiceComparisonDraft extends Pick<ServiceIsLeaf, 'ref' | 'operator' | 'unit'> {
  readonly value: ServiceScalar | (string | number)[]
}

export const NO_SERVICE_VALUE: ServiceComparisonDraft = {
  ref: { service: '', value: '' },
  operator: 'eq',
  value: '',
}

function namesItem(ref: ServiceValueRef, service: ServiceDescriptor): boolean {
  return service.itemNoun === null || service.allItems || ref.item !== undefined
}

/** Whether the ref names all that the service asks for. What nobody declares is not judged. */
function isWholeRef(ref: ServiceValueRef, catalog: Asked<ServiceCatalogView>): boolean {
  const service = catalog?.services.find(({ id }) => id === ref.service)
  const declared = service?.values.find(({ id }) => id === ref.value)
  if (service === undefined || declared === undefined) return true
  return (
    namesItem(ref, service) &&
    declared.args.every(({ key, optional }) => optional === true || ref.args?.[key] !== undefined)
  )
}

/**
 * Whether there is something to save: a value of a service with its item and its arguments, and
 * what it is compared to.
 */
export function isWholeComparison(
  { ref, value }: ServiceComparisonDraft,
  catalog?: Asked<ServiceCatalogView>,
): boolean {
  if (ref.service === '' || ref.value === '') return false
  return (!Array.isArray(value) || value.length > 0) && isWholeRef(ref, catalog)
}

function serviceRefsOf(recipe: AutomationRecipe): readonly ServiceValueRef[] {
  return [
    recipe.when,
    ...recipe.actions.flatMap((action) => stepConditionsOf(action).map(({ when }) => when)),
  ].flatMap((when) => serviceLeavesOf(when).map(({ ref }) => ref))
}

/** Whether a condition chosen since the recipe was opened lacks something its service asks for. */
export function hasIncompleteService(
  recipe: AutomationRecipe,
  opened: AutomationRecipe,
  catalog: Asked<ServiceCatalogView>,
): boolean {
  const stored = new Set(serviceRefsOf(opened).map(serviceRefKey))
  return serviceRefsOf(recipe).some(
    (ref) => !stored.has(serviceRefKey(ref)) && !isWholeRef(ref, catalog),
  )
}

export function namesService(recipe: AutomationRecipe): boolean {
  return serviceRefsOf(recipe).length > 0
}

type Comparison = Pick<ServiceComparisonDraft, 'operator' | 'value' | 'unit'>

/** What picking a value first compares: something the service can really say. */
function firstComparison(declared: ServiceValueDescriptor): Comparison {
  if (declared.kind === 'number') {
    const units = declared.quantity === null ? [] : unitsForQuantity(declared.quantity)
    return { operator: 'gt', value: 0, ...(units.length > 1 ? { unit: units[0] } : {}) }
  }
  if (declared.kind === 'boolean') return { operator: 'eq', value: true }
  return { operator: 'eq', value: declared.enumValues?.[0]?.value ?? '' }
}

/** The first choice of every closed argument; an open one is left to the person. */
function firstArgs(args: readonly ServiceArg[]): ServiceArgs | undefined {
  const chosen = args.flatMap(({ key, offer, optional }) => {
    const first = offer.kind === 'enum' && optional !== true ? offer.values[0] : undefined
    return first === undefined ? [] : [[key, first.value] as const]
  })
  return chosen.length === 0 ? undefined : Object.fromEntries(chosen)
}

export function withService(service: string): ServiceComparisonDraft {
  return { ...NO_SERVICE_VALUE, ref: { service, value: '' } }
}

/** Another value: the item stays, the arguments and the comparison belonged to the old one. */
export function withServiceValue(
  { ref }: ServiceComparisonDraft,
  declared: ServiceValueDescriptor,
): ServiceComparisonDraft {
  const args = firstArgs(declared.args)
  return {
    ref: {
      service: ref.service,
      ...(ref.item === undefined ? {} : { item: ref.item }),
      value: declared.id,
      ...(args === undefined ? {} : { args }),
    },
    ...firstComparison(declared),
  }
}

/** `undefined` = all of them together. */
export function withServiceItem(
  draft: ServiceComparisonDraft,
  item: string | undefined,
): ServiceComparisonDraft {
  const { item: _item, ...ref } = draft.ref
  return { ...draft, ref: item === undefined ? ref : { ...ref, item } }
}

export function withServiceArg(
  draft: ServiceComparisonDraft,
  key: string,
  value: ServiceScalar | undefined,
): ServiceComparisonDraft {
  const { args = {}, ...ref } = draft.ref
  const { [key]: _old, ...others } = args
  const next = value === undefined ? others : { ...others, [key]: value }
  return { ...draft, ref: Object.keys(next).length === 0 ? ref : { ...ref, args: next } }
}

/** Another comparison keeps what was typed; a list that is emptied goes back to the first choice. */
export function withServiceOperator(
  draft: ServiceComparisonDraft,
  operator: AutomationConditionOperator,
  declared: ServiceValueDescriptor,
): ServiceComparisonDraft {
  if (operator === 'in') {
    const { unit: _unit, ...rest } = draft
    return { ...rest, operator, value: toList(draft.value).filter((one) => one !== '') }
  }
  const emptied = Array.isArray(draft.value) && draft.value.length === 0
  const value = emptied ? firstComparison(declared).value : toScalar(draft.value)
  return { ...draft, operator, value }
}

/** The comparisons the value takes, and the stored one even when it is not among them. */
export function serviceOperators(
  declared: ServiceValueDescriptor,
  stored: AutomationConditionOperator,
): readonly AutomationConditionOperator[] {
  const offered = SERVICE_OPERATORS[declared.kind]
  return offered.includes(stored) ? offered : [...offered, stored]
}

/** The items a comparison may name: a rule or an automation of the house reads the house's alone. */
export function itemsFor(
  answer: ServiceItemsAnswer,
  readsAs: 'house' | 'me',
): readonly ServiceItem[] | null {
  if (answer.items === null) return null
  return readsAs === 'me' ? answer.items : answer.items.filter(({ owner }) => owner === 'house')
}

/** Why what is stored cannot be shown as it is. Not asked, not answered and not there all differ. */
export type ServiceTrouble =
  | 'catalog-failed'
  | 'none'
  | 'service-silent'
  | 'service-gone'
  | 'value-gone'
  | 'args-gone'
  | 'items-failed'
  | 'items-none'
  | 'item-gone'

export interface ServiceCatalogView {
  readonly services: readonly ServiceDescriptor[]
  readonly complete: boolean
}

/** `undefined` = not answered yet, `null` = the question failed. */
export type Asked<T> = T | null | undefined

export function serviceTrouble(
  { ref }: ServiceComparisonDraft,
  catalog: Asked<ServiceCatalogView>,
  items: Asked<readonly ServiceItem[]>,
): ServiceTrouble | null {
  if (catalog === undefined) return null
  if (catalog === null) return 'catalog-failed'
  if (ref.service === '') {
    if (catalog.services.length > 0) return null
    return catalog.complete ? 'none' : 'service-silent'
  }
  const service = catalog.services.find(({ id }) => id === ref.service)
  if (service === undefined) return catalog.complete ? 'service-gone' : 'service-silent'
  const declared = service.values.find(({ id }) => id === ref.value)
  if (declared === undefined && ref.value !== '') return 'value-gone'
  const takes = declared?.args ?? []
  if (Object.keys(ref.args ?? {}).some((key) => !takes.some((arg) => arg.key === key))) {
    return 'args-gone'
  }
  if (service.itemNoun === null || items === undefined) return null
  if (items === null) return 'items-failed'
  if (ref.item !== undefined) return items.some(({ id }) => id === ref.item) ? null : 'item-gone'
  return items.length === 0 && !service.allItems ? 'items-none' : null
}

/** Whether the ref can be asked: every part the service wants is there. */
export function isAskable({ ref }: ServiceComparisonDraft, service: ServiceDescriptor): boolean {
  const declared = service.values.find(({ id }) => id === ref.value)
  if (declared === undefined || !argsFit(declared.args, ref.args ?? {})) return false
  return namesItem(ref, service)
}
