/** Are these the arguments a value, a list or an action takes? */
import type { ServiceArg, ServiceOffer } from './declaration.js'
import type { ServiceArgs, ServiceScalar } from './refs.js'

export function offerFits(offer: ServiceOffer, value: ServiceScalar): boolean {
  switch (offer.kind) {
    case 'enum':
      return offer.values.some((choice) => choice.value === value)
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= (offer.min ?? -Infinity) &&
        value <= (offer.max ?? Infinity)
      )
    case 'text':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'time':
      return typeof value === 'number' && Number.isFinite(value)
  }
}

export function argsFit(declared: readonly ServiceArg[] | undefined, given: ServiceArgs): boolean {
  const known = declared ?? []
  if (Object.keys(given).some((key) => !known.some((arg) => arg.key === key))) return false
  return known.every((arg) => {
    const value = Object.hasOwn(given, arg.key) ? given[arg.key] : undefined
    return value === undefined ? arg.optional === true : offerFits(arg.offer, value)
  })
}

/** The same arguments, whatever order they are written in. */
export function sameArgs(a: ServiceArgs, b: ServiceArgs): boolean {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  )
}
