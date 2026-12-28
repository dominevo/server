/**
 * How the pictures of the native render tests become entries. A spec is a picture name with holes; each
 * hole lists what can stand in it, in order, with its name in English. A `{look}` hole is dark or light
 * and makes one entry with two pictures.
 *
 * The names are those `WIDGET_RENDER_OUT=<dir> swift test --filter WidgetRenderTests` writes in the
 * viewer (`modules/push-kit/ios`). A picture no spec covers, or a spec with no picture, is an error of
 * `scripts/check-design-catalogue.ts --native <dir>`.
 */
import {
  type CatalogueEntry,
  entriesOf,
  type Look,
  type Picture,
  type SystemId,
  type Use,
} from './model.js'

export interface HoleValue {
  /** Empty: it is the usual one, and says nothing. */
  readonly name: string
  readonly limit?: boolean
}
type Hole = Readonly<Record<string, string | HoleValue>>

export interface NativeSpec {
  readonly system: SystemId
  readonly widget: string
  readonly group: string
  readonly picture: string
  readonly holes?: Readonly<Record<string, Hole>>
  /** Said before the words of the holes. */
  readonly name?: string
  readonly looks?: Readonly<Record<string, Look>>
  readonly use?: Use
  readonly sheet?: boolean
}

export const limit = (name: string): HoleValue => ({ name, limit: true })

const DARK_AND_LIGHT: Readonly<Record<string, Look>> = { dark: 'dark', light: 'light' }
const HOLE = /\{(\w+)\}/g

interface Filled {
  readonly picture: string
  readonly words: readonly string[]
  readonly limit: boolean
}

function fill(spec: NativeSpec): readonly Filled[] {
  const holes = [...spec.picture.matchAll(HOLE)].map((match) => match[1] ?? '')
  const start: Filled = {
    picture: spec.picture,
    words: spec.name === undefined ? [] : [spec.name],
    limit: spec.use === 'limit',
  }
  return holes
    .filter((hole) => hole !== 'look')
    .reduce<readonly Filled[]>(
      (all, hole) => {
        const values = spec.holes?.[hole]
        if (!values) throw new Error(`"${spec.picture}": nothing is listed for {${hole}}`)
        return all.flatMap((one) =>
          entriesOf(values).map(([word, value]) => {
            const { name, limit: isLimit = false } =
              typeof value === 'string' ? { name: value } : value
            return {
              picture: one.picture.replace(`{${hole}}`, word),
              words: name === '' ? one.words : [...one.words, name],
              limit: one.limit || isLimit,
            }
          }),
        )
      },
      [start],
    )
}

function picturesOf(picture: string, spec: NativeSpec): readonly Picture[] {
  if (!picture.includes('{look}')) return [{ look: 'any', name: picture }]
  return entriesOf(spec.looks ?? DARK_AND_LIGHT).map(([word, look]) => ({
    look,
    name: picture.replace('{look}', word),
  }))
}

const slug = (words: string): string =>
  words
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export function entriesOfSpec(spec: NativeSpec): readonly CatalogueEntry[] {
  return fill(spec).map((filled) => ({
    id: `${spec.system}_${slug(filled.picture.replace('{look}', ''))}`,
    system: spec.system,
    widget: `${spec.system}_${slug(spec.widget)}`,
    widgetName: spec.widget,
    group: spec.group,
    name: filled.words.join(', '),
    use: filled.limit ? 'limit' : (spec.use ?? 'choose'),
    sheet: spec.sheet ?? false,
    pictures: picturesOf(filled.picture, spec),
  }))
}
