/**
 * The key of every text leaf of the cap vocabulary (D1112).
 *
 * A key is the path of the leaf inside its projected entry: `<cap>.<prop>…<leaf>`.
 * An object property keeps its name (`byType` / `byRole` keep the enum value);
 * an array element is named by its first identity field. One walk serves the
 * generator and the guard, so they agree on every key by construction.
 */

/** The fields that name an array element, in order of preference. */
export const IDENTITY_FIELDS = ['id', 'key', 'field', 'value', 'category'] as const

/** The name of an array element, or undefined when it has no identity field. */
export function elementName(element: unknown): string | undefined {
  if (element === null || typeof element !== 'object') return undefined
  for (const field of IDENTITY_FIELDS) {
    const value = Reflect.get(element, field)
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/** Raised for a shape the grammar cannot name: nothing is guessed. */
export class CapVocabKeyError extends Error {}

/** The property names from the entry's root to the value, array positions left out. */
export type Trail = readonly string[]

/** Does this value, at this trail, hold a text leaf anywhere inside it? */
function holdsLeaf(value: unknown, isLeaf: LeafTest, trail: Trail): boolean {
  if (isLeaf(value, trail)) return true
  if (Array.isArray(value)) return value.some((v) => holdsLeaf(v, isLeaf, trail))
  if (value !== null && typeof value === 'object')
    return Object.entries(value).some(([k, v]) => holdsLeaf(v, isLeaf, [...trail, k]))
  return false
}

export type LeafTest = (value: unknown, trail: Trail) => boolean

/**
 * Rebuilds `value` with every leaf `isLeaf` accepts replaced by `replace(key,
 * leaf)`. `key` is the dotted path under `prefix`. A duplicate key, or an array
 * element that holds text but has no identity field, is refused.
 */
export function mapVocabLeaves(
  prefix: string,
  value: unknown,
  isLeaf: LeafTest,
  replace: (key: string, leaf: unknown) => unknown,
  seen: Set<string> = new Set(),
  trail: Trail = [],
): unknown {
  if (isLeaf(value, trail)) {
    if (seen.has(prefix)) throw new CapVocabKeyError(`duplicate key ${prefix}`)
    seen.add(prefix)
    return replace(prefix, value)
  }
  if (Array.isArray(value)) {
    const names = new Set<string>()
    return value.map((element) => {
      const name = elementName(element)
      if (name === undefined) {
        if (holdsLeaf(element, isLeaf, trail))
          throw new CapVocabKeyError(
            `${prefix}: an array element holding text has no identity field`,
          )
        return element
      }
      if (names.has(name)) throw new CapVocabKeyError(`${prefix}: two elements are named '${name}'`)
      names.add(name)
      return mapVocabLeaves(`${prefix}.${name}`, element, isLeaf, replace, seen, trail)
    })
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, child]) => [
        name,
        mapVocabLeaves(`${prefix}.${name}`, child, isLeaf, replace, seen, [...trail, name]),
      ]),
    )
  }
  return value
}

/** The property names whose string value is a text in a declared (English-only) entry. */
const TEXT_FIELDS: ReadonlySet<string> = new Set([
  'noun',
  'label',
  'phrase',
  'whenTrue',
  'whenFalse',
  'quantity',
])

/**
 * A text leaf of a DECLARED entry: a string under a text field. `quantity` is
 * also the name of a physical quantity kind under an `offer`, which is no text.
 */
export const DECLARED_TEXT: LeafTest = (value, trail) => {
  if (typeof value !== 'string') return false
  const name = trail[trail.length - 1]
  if (name === undefined || !TEXT_FIELDS.has(name)) return false
  return !(name === 'quantity' && trail.includes('offer'))
}
