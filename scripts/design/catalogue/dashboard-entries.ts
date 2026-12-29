/** The entries of the dashboards, from the manifest. The order is the one the pictures are taken in. */
import type { DashboardWidgetVariants, VariantGroup } from './code-registry.js'
import { KIND_NAMES, LIMIT_CASES, STYLE_NAMES, WIDGET_NAMES } from './dashboard-names.js'
import type { CatalogueEntry, Picture, Use } from './model.js'

export interface DashboardVariant {
  readonly widget: string
  readonly style: string | null
  readonly kind: string | null
  readonly size: string
  readonly state: string | null
}

export interface DashboardEntry {
  readonly entry: CatalogueEntry
  readonly variant: DashboardVariant
}

/** Of the names in `dashboard-names.ts`: a word of the code nobody gave a name to is an error. */
export function nameIn(names: Readonly<Record<string, string>>, word: string): string {
  const name = names[word]
  if (name === undefined) {
    throw new Error(`"${word}" has no name in scripts/design/catalogue/dashboard-names.ts`)
  }
  return name
}

export const sizeName = (size: string): string => {
  const [columns = '', rows = ''] = size.split('x')
  return `${columns} × ${rows}`
}

const picturesOf = (id: string): readonly Picture[] =>
  (['dark', 'light'] as const).map((look) => ({ look, name: `${id}--${look}` }))

function entryOf(variant: DashboardVariant, use: Use, group: string, name: string): DashboardEntry {
  const { widget, style, kind, size, state } = variant
  const id = ['dashboard', widget, style ?? 'plain', kind, size, state]
    .filter((part) => part !== null)
    .join('_')
  return {
    variant,
    entry: {
      id,
      system: 'dashboard',
      widget: `dashboard_${widget}`,
      widgetName: nameIn(WIDGET_NAMES, widget),
      group,
      name,
      use,
      sheet: false,
      pictures: picturesOf(id),
    },
  }
}

/** What stands over the sizes of one style: the style, and the kind of device where there are more. */
function groupName({ style, kind }: VariantGroup, kinds: number, isStyled: boolean): string {
  if (style === null) return isStyled ? 'Without a style' : 'Sizes'
  const words = nameIn(STYLE_NAMES, style)
  return kind !== null && kinds > 1 ? `${nameIn(KIND_NAMES, kind)}, ${words.toLowerCase()}` : words
}

function useOf(placedOnly: boolean, isStyled: boolean, { style }: VariantGroup): Use {
  // What can have a style is added with one; one without is from a page made before there were any.
  return placedOnly || (isStyled && style === null) ? 'placed' : 'choose'
}

function entriesOfWidget(widget: DashboardWidgetVariants): readonly DashboardEntry[] {
  const kinds = new Set(widget.variants.flatMap(({ kind }) => (kind === null ? [] : [kind]))).size
  const isStyled = widget.variants.some(({ style }) => style !== null)
  const drawn = widget.variants.flatMap((group) =>
    group.sizes.map((size) =>
      entryOf(
        { widget: widget.id, style: group.style, kind: group.kind, size, state: null },
        useOf(widget.placedOnly, isStyled, group),
        groupName(group, kinds, isStyled),
        sizeName(size),
      ),
    ),
  )
  const limits = LIMIT_CASES.filter((one) => one.widget === widget.id).map(
    ({ style, size, state, name }) =>
      entryOf(
        { widget: widget.id, style, kind: null, size, state },
        'limit',
        'Limit cases',
        `${name}, ${sizeName(size)}${isStyled && style === null ? ', without a style' : ''}`,
      ),
  )
  return [...drawn, ...limits]
}

export const dashboardEntries = (
  widgets: readonly DashboardWidgetVariants[],
): readonly DashboardEntry[] => widgets.flatMap(entriesOfWidget)

/** Names for words the code does not have, and limit cases of a style or a size it does not have. */
export function staleNames(widgets: readonly DashboardWidgetVariants[]): readonly string[] {
  const ids = new Set(widgets.map(({ id }) => id))
  const groups = widgets.flatMap(({ variants }) => variants)
  const styles = new Set(groups.map(({ style }) => style))
  const kinds = new Set(groups.map(({ kind }) => kind))
  const unknown = (names: object, known: ReadonlySet<string | null>, what: string) =>
    Object.keys(names)
      .filter((word) => !known.has(word))
      .map((word) => `${what} "${word}"`)
  const limits = LIMIT_CASES.filter(
    ({ widget, style, size }) =>
      !widgets.some(
        ({ id, variants }) =>
          id === widget && variants.some((one) => one.style === style && one.sizes.includes(size)),
      ),
  ).map(({ widget, state }) => `limit case "${state}" of "${widget}"`)
  return [
    ...unknown(WIDGET_NAMES, ids, 'widget'),
    ...unknown(STYLE_NAMES, styles, 'style'),
    ...unknown(KIND_NAMES, kinds, 'kind'),
    ...limits,
  ]
}
