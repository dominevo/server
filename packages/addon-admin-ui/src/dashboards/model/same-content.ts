/**
 * Whether two dashboards say the same. The order of the widgets of a section means nothing, since a
 * grid places them, and neither does the order of an object's keys. The order of the sections of a
 * layout does: the other sizes show them in it (`derive.ts`).
 */
import type {
  DashboardBreakpoint,
  DashboardContent,
  DashboardPage,
  PageLayout,
} from '@dominevo/types/client'
import { hashKey } from '@tanstack/react-query'

const byId = <T extends { readonly id: string }>(items: readonly T[]): readonly T[] =>
  items.toSorted((a, b) => (a.id < b.id ? -1 : 1))

function unorderedLayout(layout: PageLayout): PageLayout {
  const sections = layout.sections.map((pos) => ({ ...pos, widgets: [...byId(pos.widgets)] }))
  return { ...layout, sections }
}

function unorderedPage(page: DashboardPage): DashboardPage {
  const layoutOf = (breakpoint: DashboardBreakpoint): PageLayout | undefined => {
    const layout = page.layouts[breakpoint]
    return layout && unorderedLayout(layout)
  }
  return {
    ...page,
    sections: page.sections.map((s) => ({ ...s, widgets: [...byId(s.widgets)] })),
    // A layout of a breakpoint this version does not know is compared as it is.
    layouts: {
      ...page.layouts,
      phone: layoutOf('phone'),
      tablet: layoutOf('tablet'),
      desktop: layoutOf('desktop'),
    },
  }
}

export const sameLayout = (a: PageLayout, b: PageLayout): boolean =>
  hashKey([unorderedLayout(a)]) === hashKey([unorderedLayout(b)])

export const sameContent = (a: DashboardContent, b: DashboardContent): boolean =>
  hashKey([{ ...a, pages: a.pages.map(unorderedPage) }]) ===
  hashKey([{ ...b, pages: b.pages.map(unorderedPage) }])

/** Whether two pages have the same sections with the same widgets, whatever these say. */
export function sameWidgets(a: DashboardPage, b: DashboardPage): boolean {
  const named = (page: DashboardPage): string =>
    hashKey(byId(page.sections).map(({ id, widgets }) => [id, byId(widgets).map((w) => w.id)]))
  return named(a) === named(b)
}

/** The breakpoints, those this version does not know included, whose layouts are not the same. */
export function differingLayouts(a: DashboardPage, b: DashboardPage): readonly string[] {
  const layoutsOf = (page: DashboardPage): ReadonlyMap<string, unknown> =>
    new Map(Object.entries(unorderedPage(page).layouts))
  const [inA, inB] = [layoutsOf(a), layoutsOf(b)]
  return [...new Set([...inA.keys(), ...inB.keys()])].filter(
    (breakpoint) => hashKey([inA.get(breakpoint)]) !== hashKey([inB.get(breakpoint)]),
  )
}
