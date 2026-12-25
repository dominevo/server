/**
 * Take devices out of a dashboard document (planning#765): a removed device, or the ones a person
 * who duplicates cannot see. A widget that loses its last device goes, with its grid item in every
 * layout this version knows. A widget that never named a device stays. In a breakpoint this version
 * does not know the position is left behind; the reader ignores one that names nothing.
 */
import {
  type DashboardContent,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
  DashboardBreakpointSchema,
  type PageLayout,
} from '@dominevo/types'

function withoutDevices(
  widget: DashboardWidget,
  gone: ReadonlySet<number>,
): DashboardWidget | null {
  const devices = widget.devices.filter((id) => !gone.has(id))
  if (devices.length === widget.devices.length) return widget
  return devices.length === 0 ? null : { ...widget, devices }
}

function dropFromSection(section: DashboardSection, gone: ReadonlySet<number>): DashboardSection {
  return {
    ...section,
    widgets: section.widgets.flatMap((widget) => withoutDevices(widget, gone) ?? []),
  }
}

function dropPositions(layout: PageLayout, kept: ReadonlySet<string>): PageLayout {
  return {
    ...layout,
    sections: layout.sections.map((pos) => ({
      ...pos,
      widgets: pos.widgets.filter((item) => kept.has(item.id)),
    })),
  }
}

function dropFromPage(page: DashboardPage, gone: ReadonlySet<number>): DashboardPage {
  const sections = page.sections.map((section) => dropFromSection(section, gone))
  const kept = new Set(sections.flatMap((section) => section.widgets.map((widget) => widget.id)))
  const edited = DashboardBreakpointSchema.options.flatMap((breakpoint) => {
    const layout = page.layouts[breakpoint]
    return layout === undefined ? [] : [[breakpoint, dropPositions(layout, kept)] as const]
  })
  return { ...page, sections, layouts: { ...page.layouts, ...Object.fromEntries(edited) } }
}

export function dropDevices(
  content: DashboardContent,
  gone: ReadonlySet<number>,
): DashboardContent {
  return { ...content, pages: content.pages.map((page) => dropFromPage(page, gone)) }
}
