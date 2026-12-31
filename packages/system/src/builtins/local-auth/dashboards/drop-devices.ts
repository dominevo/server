/**
 * Take devices out of a dashboard document (planning#765): a removed device, or the ones a person
 * who duplicates cannot see. A widget that loses its last device goes, with its grid item in every
 * layout this version knows. A widget that never named a device stays. A chip of a page follows the
 * same rule, so a `people` chip loses only those ids. In a breakpoint this version
 * does not know the position is left behind; the reader ignores one that names nothing.
 *
 * A device that is only read goes too. The second device of a tile goes from its field and the
 * widget stays. In a computed value its place stays, without a device: a sum
 * then has no value and its card says why, where a sum of the others would be a believable wrong
 * number. A condition that reads it goes whole, also the part on other devices: nobody can read the
 * device any more, and a condition that cannot be read shows the widget (`judge-conditions`). What is
 * left of it could say no and hide a widget that showed.
 */
import {
  autoWidgetReadings,
  conditionDevices,
  type DashboardChip,
  type DashboardContent,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
  DashboardBreakpointSchema,
  type PageLayout,
  secondFieldOf,
} from '@dominevo/types'

const isGone = (input: unknown, gone: ReadonlySet<number>): input is object =>
  typeof input === 'object' &&
  input !== null &&
  'deviceId' in input &&
  typeof input.deviceId === 'number' &&
  gone.has(input.deviceId)

function withoutInputs(widget: DashboardWidget, gone: ReadonlySet<number>): DashboardWidget {
  const { inputs } = widget.config
  if (!Array.isArray(inputs) || !autoWidgetReadings(widget).some((one) => gone.has(one.deviceId))) {
    return widget
  }
  const left = inputs.map((input: unknown) =>
    isGone(input, gone) ? { ...input, deviceId: null } : input,
  )
  return { ...widget, config: { ...widget.config, inputs: left } }
}

function withoutCondition(widget: DashboardWidget, gone: ReadonlySet<number>): DashboardWidget {
  const { visible, ...others } = widget
  if (visible?.when === undefined) return widget
  const { when, ...rest } = visible
  if (![...conditionDevices(when)].some((id) => gone.has(id))) return widget
  return Object.keys(rest).length === 0 ? others : { ...widget, visible: rest }
}

function withoutSecond(widget: DashboardWidget, gone: ReadonlySet<number>): DashboardWidget {
  const device = secondFieldOf(widget)
  if (device === undefined || !gone.has(device)) return widget
  const { second: _gone, ...others } = widget
  return others
}

function withoutDevices(
  widget: DashboardWidget,
  gone: ReadonlySet<number>,
): DashboardWidget | null {
  const devices = widget.devices.filter((id) => !gone.has(id))
  const opensNone = devices.length === 0 && widget.devices.length > 0
  // A computed value is made of its readings; the device it opens is only where a tap goes.
  if (opensNone && autoWidgetReadings(widget).length === 0) return null
  const kept = withoutSecond({ ...widget, devices }, gone)
  return withoutCondition(withoutInputs(kept, gone), gone)
}

/** A chip left with no device goes, whatever its source. One that never named a device stays. */
function withoutChipDevices(chip: DashboardChip, gone: ReadonlySet<number>): DashboardChip | null {
  const devices = chip.devices.filter((id) => !gone.has(id))
  if (devices.length === chip.devices.length) return chip
  return devices.length === 0 ? null : { ...chip, devices }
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
  const chips = page.chips?.flatMap((chip) => withoutChipDevices(chip, gone) ?? [])
  return {
    ...page,
    sections,
    layouts: { ...page.layouts, ...Object.fromEntries(edited) },
    ...(chips === undefined ? {} : { chips }),
  }
}

export function dropDevices(
  content: DashboardContent,
  gone: ReadonlySet<number>,
): DashboardContent {
  return { ...content, pages: content.pages.map((page) => dropFromPage(page, gone)) }
}
