/**
 * The quick chips of a dashboard page (planning#1697): one line of small things above the sections.
 *
 * Like the look of a widget, a chip stores plain text: a value this version does not know is kept as
 * it came and read as absent, so an unknown `tap` never runs anything.
 */
import { z } from 'zod'
import { DashboardIdSchema, deviceListProblems } from './dashboard-common.js'
import type { KeepsUnknown } from './keeps-unknown.js'

export const DASHBOARD_CHIP_BOUNDS = {
  /** The people of one `people` chip. */
  devices: 32,
  /** Characters of each text field. */
  fieldLength: 64,
} as const

export const DASHBOARD_CHIP_SOURCES = ['device', 'people'] as const
export type DashboardChipSource = (typeof DASHBOARD_CHIP_SOURCES)[number]

export const DASHBOARD_CHIP_SHOWS = ['state', 'battery'] as const
export type DashboardChipShow = (typeof DASHBOARD_CHIP_SHOWS)[number]

export const DASHBOARD_CHIP_TAPS = ['action', 'details'] as const
export type DashboardChipTap = (typeof DASHBOARD_CHIP_TAPS)[number]

const ChipShape = z.object({
  id: DashboardIdSchema,
  /** One of `DASHBOARD_CHIP_SOURCES`. */
  source: z.string(),
  /** The only place that gives access to a device. */
  devices: z.array(z.number()),
  /** One of `DASHBOARD_CHIP_SHOWS`; absent = `state`. */
  show: z.string().optional(),
  /** `hidden`; absent = the name is shown. */
  name: z.string().optional(),
  /** One of `DASHBOARD_CHIP_TAPS`; absent = `details`. */
  tap: z.string().optional(),
})

function chipProblems(chip: z.infer<typeof ChipShape>): readonly string[] {
  const { devices, fieldLength } = DASHBOARD_CHIP_BOUNDS
  const long = (['source', 'show', 'name', 'tap'] as const)
    .filter((field) => (chip[field] ?? '').length > fieldLength)
    .map((field) => `has a ${field} over ${fieldLength} characters`)
  return [
    ...long,
    ...(chip.source === 'device' && chip.devices.length !== 1 ? ['needs one device'] : []),
    ...(chip.source === 'people' && chip.devices.length === 0 ? ['names no device'] : []),
    ...deviceListProblems(chip.devices, devices),
  ]
}

export const DashboardChipSchema: KeepsUnknown<typeof ChipShape> = ChipShape.loose().superRefine(
  (chip, ctx) => {
    for (const problem of chipProblems(chip)) {
      ctx.addIssue({ code: 'custom', message: `chip "${chip.id}" ${problem}` })
    }
  },
)
export type DashboardChip = z.infer<typeof DashboardChipSchema>

/** A chip as this version draws it: every unknown value already read as absent. */
export interface DashboardDrawnChip {
  readonly id: string
  readonly source: DashboardChipSource
  readonly devices: readonly number[]
  readonly show: DashboardChipShow
  readonly nameHidden: boolean
  /** `action` runs the device's primary command. A `people` chip has none. */
  readonly tap: DashboardChipTap
}

/** `null` for a source this version does not know: the page does not draw that chip. */
export function chipOf(chip: DashboardChip): DashboardDrawnChip | null {
  const source = DASHBOARD_CHIP_SOURCES.find((known) => known === chip.source)
  if (source === undefined) return null
  const tap = DASHBOARD_CHIP_TAPS.find((known) => known === chip.tap) ?? 'details'
  return {
    id: chip.id,
    source,
    devices: chip.devices,
    show: DASHBOARD_CHIP_SHOWS.find((known) => known === chip.show) ?? 'state',
    nameHidden: chip.name === 'hidden',
    tap: source === 'device' ? tap : 'details',
  }
}

/** The chips a page draws, in display order. */
export const dashboardChipsOf = (page: {
  readonly chips?: readonly DashboardChip[] | undefined
}): readonly DashboardDrawnChip[] => (page.chips ?? []).flatMap((chip) => chipOf(chip) ?? [])
