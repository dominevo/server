/**
 * When a widget is shown. A rule keeps a page tidy and is no permission: the document and what each
 * person reaches stay the same, and so does the stored layout. Pure.
 */
import {
  autoWidgetOf,
  conditionDevices,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardWidget,
  type GridItem,
  type PageLayout,
  type SectionPos,
  widgetConditionProblem,
} from '@dominevo/types/client'
import type { DashboardCondition, DashboardVerdict } from '../data/port'
import { settleSections } from './derive'

export type HiddenBecause = 'screen' | 'people' | 'condition' | 'empty'

export interface Looker {
  readonly breakpoint: DashboardBreakpoint
  /** Absent while nobody can tell who is looking: what carries a rule about people stays hidden. */
  readonly callerId: string | undefined
  /** What the hub said of the condition of a widget; nothing said yet shows it. */
  readonly verdictOf: (widgetId: string) => DashboardVerdict | undefined
  /** An automatic list that found nothing, and everything it looked at answered. */
  readonly isEmpty: (widgetId: string) => boolean
}

export const hasRule = ({ visible }: DashboardWidget): boolean =>
  visible !== undefined &&
  (visible.screens !== undefined || visible.people !== undefined || visible.when !== undefined)

const hidesWhenEmpty = (widget: DashboardWidget): boolean =>
  autoWidgetOf(widget) === 'auto-list' && widget.config['empty'] === 'hide'

function isForThem({ visible }: DashboardWidget, callerId: string | undefined): boolean {
  if (visible?.people === undefined) return true
  if (callerId === undefined) return false
  const { mode, userIds } = visible.people
  return userIds.includes(callerId) === (mode === 'only')
}

/** `null` = it is shown. */
export function hiddenBecause(widget: DashboardWidget, looker: Looker): HiddenBecause | null {
  const { visible } = widget
  const isEmpty = hidesWhenEmpty(widget) && looker.isEmpty(widget.id)
  if (visible === undefined) return isEmpty ? 'empty' : null
  if (visible.screens && !visible.screens.includes(looker.breakpoint)) return 'screen'
  if (!isForThem(widget, looker.callerId)) return 'people'
  if (visible.when !== undefined && looker.verdictOf(widget.id) === 'hidden') return 'condition'
  return isEmpty ? 'empty' : null
}

export const widgetsOf = (page: DashboardPage): readonly DashboardWidget[] =>
  page.sections.flatMap(({ widgets }) => widgets)

export const conditionsOf = (page: DashboardPage): readonly DashboardCondition[] =>
  widgetsOf(page).flatMap(({ id, visible }) =>
    visible?.when === undefined ? [] : [{ widgetId: id, when: visible.when }],
  )

/** The devices these conditions read; none of one this version cannot read. */
export const devicesRead = (conditions: readonly DashboardCondition[]): ReadonlySet<number> =>
  new Set(
    conditions.flatMap(({ when }) =>
      widgetConditionProblem(when) === null ? [...conditionDevices(when)] : [],
    ),
  )

export const hiddenOn = (page: DashboardPage, looker: Looker): ReadonlySet<string> =>
  new Set(
    widgetsOf(page)
      .filter((widget) => hiddenBecause(widget, looker) !== null)
      .map(({ id }) => id),
  )

const covers = (items: readonly GridItem[], row: number): boolean =>
  items.some(({ y, h }) => row >= y && row < y + h)

/** The section without what is hidden. Only a row that hiding left empty closes. */
function withoutHidden(section: SectionPos, hidden: ReadonlySet<string>): SectionPos {
  const kept = section.widgets.filter(({ id }) => !hidden.has(id))
  const gone = section.widgets.filter(({ id }) => hidden.has(id))
  if (gone.length === 0) return section
  const closedAbove = (y: number): number =>
    Array.from({ length: y }, (_, row) => row).filter(
      (row) => covers(gone, row) && !covers(kept, row),
    ).length
  return { ...section, widgets: kept.map((one) => ({ ...one, y: one.y - closedAbove(one.y) })) }
}

/** The page as this person sees it now: a section that hiding emptied goes with its title. */
export function shownLayout(
  layout: PageLayout,
  hidden: ReadonlySet<string>,
  columns: number,
): PageLayout {
  if (hidden.size === 0) return layout
  const sections = layout.sections.flatMap((section) => {
    const left = withoutHidden(section, hidden)
    return left.widgets.length === 0 && section.widgets.length > 0 ? [] : [left]
  })
  return { ...layout, sections: [...settleSections(sections, columns)] }
}
