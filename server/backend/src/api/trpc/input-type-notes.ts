/**
 * The types superjson notes beside an input (`meta.values`), checked before its reader applies them.
 *
 * JSON has no date or `undefined`, so the sender writes a stand-in and notes the type. A note is
 * applied only when it is one our serializer writes for a type our methods take: at a place that
 * exists, once, over a stand-in of that type, inside the bounds below, which are for one input.
 *
 * It follows the notes in the order the reader applies them, children before their parent.
 */
import { childOf, isPlainRecord, keysOf, MAX_NOTE_DEPTH } from './input-note-paths.js'

/**
 * Noted places in one input. The largest input we take in ordinary calls is a batch of records (1000
 * records, 4 MiB): this leaves 100 dates or `undefined` fields for each of them.
 */
export const MAX_TYPE_NOTES = 100_000
/**
 * Steps from the root, summed over every note, because the reader starts at the root each time.
 * Ten for each of {@link MAX_TYPE_NOTES}; a field of a record in a batch is at four or five.
 */
export const MAX_TYPE_NOTE_STEPS = 1_000_000
/** An ISO date has at most 27 characters; other spellings a caller may write by hand still fit. */
export const MAX_DATE_CHARS = 64

const TYPED_ARRAYS: ReadonlySet<unknown> = new Set([
  'Int8Array',
  'Uint8Array',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'Uint8ClampedArray',
])
/** The numbers JSON cannot write, as the serializer spells them. */
const SPELLED_NUMBERS: ReadonlySet<unknown> = new Set(['NaN', 'Infinity', '-Infinity', '-0'])

interface Place {
  readonly value: unknown
  /** What holds it; for the root a stand-in, so that every place has a container and a key. */
  readonly container: object
  readonly key: string
  readonly depth: number
}

/**
 * Whether `value` is what the serializer writes for `type`. The serializer knows more types; these
 * are the ones our methods take. Add one only with a method that needs it, and measure it first
 * (D1271).
 */
function fits(type: unknown, value: unknown): boolean {
  if (Array.isArray(type)) {
    // `null` is how JSON writes a NaN or an infinity among the elements.
    return (
      type.length === 2 &&
      type[0] === 'typed-array' &&
      TYPED_ARRAYS.has(type[1]) &&
      Array.isArray(value) &&
      value.every((element) => element === null || typeof element === 'number')
    )
  }
  switch (type) {
    case 'undefined':
      return value === null
    case 'number':
      return SPELLED_NUMBERS.has(value)
    case 'Date':
      return typeof value === 'string' && value.length <= MAX_DATE_CHARS
    default:
      return false
  }
}

class TypeNoteCheck {
  private notes = 0
  private steps = 0
  private readonly converted = new Map<object, Set<string>>()

  constructor(private readonly legacy: boolean) {}

  /** One node of the notes: `[type]`, `[type, notes inside]`, or only `{ path: node }`. */
  accepts(node: unknown, place: Place): boolean {
    this.steps += place.depth
    if (this.steps > MAX_TYPE_NOTE_STEPS) return false
    if (!Array.isArray(node)) return this.acceptsInside(node, place)
    if (node.length === 2 && !this.acceptsInside(node[1], place)) return false
    return (node.length === 1 || node.length === 2) && this.acceptsType(node[0], place)
  }

  private acceptsInside(nodes: unknown, place: Place): boolean {
    if (!isPlainRecord(nodes)) return false
    return Object.keys(nodes).every((path) => {
      const keys = keysOf(path, this.legacy)
      const inside = keys === null ? null : this.follow(place, keys)
      return inside !== null && this.accepts(nodes[path], inside)
    })
  }

  /** The place `keys` leads to; `null` when it is not there, or lies in one already converted. */
  private follow(from: Place, keys: readonly string[]): Place | null {
    if (from.depth + keys.length > MAX_NOTE_DEPTH) return null
    let at = from
    for (const key of keys) {
      const { value: container, depth } = at
      const value = childOf(container, key)
      if (value === undefined || typeof container !== 'object' || container === null) return null
      if (this.isConverted(at)) return null
      at = { value, container, key, depth: depth + 1 }
    }
    return at
  }

  private isConverted({ container, key }: Place): boolean {
    return this.converted.get(container)?.has(key) === true
  }

  private acceptsType(type: unknown, place: Place): boolean {
    this.notes += 1
    if (this.notes > MAX_TYPE_NOTES || this.isConverted(place)) return false
    if (!fits(type, place.value)) return false
    const keys = this.converted.get(place.container)
    if (keys === undefined) this.converted.set(place.container, new Set([place.key]))
    else keys.add(place.key)
    return true
  }
}

/** Whether superjson's reader may apply `notes` to `json`; `legacy` is the first form of a path. */
export function typeNotesAreReadable(json: unknown, notes: unknown, legacy: boolean): boolean {
  return new TypeNoteCheck(legacy).accepts(notes, { value: json, container: {}, key: '', depth: 0 })
}
