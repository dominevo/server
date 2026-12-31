/** The rules that more than one part of the dashboard document shares (planning#765). */
import { z } from 'zod'
import { DASHBOARD_ID_PATTERN } from './dashboard-raw.js'

/** How much of what is not an id a message repeats. */
const SHOWN_ID_LENGTH = 40

/** Client-made, unique in the whole document: pages, sections, widgets and chips share one namespace. */
export const DashboardIdSchema = z.string().regex(DASHBOARD_ID_PATTERN, {
  error: (issue) =>
    `"${String(issue.input).slice(0, SHOWN_ID_LENGTH)}" is not a dashboard id (8 to 24 of a-z and 0-9)`,
})

export const isCell = (value: number, min: number, max = Number.MAX_SAFE_INTEGER): boolean =>
  Number.isSafeInteger(value) && value >= min && value <= max

/** What is wrong with a list of device ids, each to follow the name of what lists them. */
export function deviceListProblems(devices: readonly number[], most: number): readonly string[] {
  if (devices.length > most) return [`has over ${most} devices`]
  const invalid = devices.find((device) => !isCell(device, 0))
  const repeated = devices.find((device, at) => devices.indexOf(device) !== at)
  return [
    ...(invalid === undefined ? [] : [`names ${invalid}, which is not a device id`]),
    ...(repeated === undefined ? [] : [`names device ${repeated} more than once`]),
  ]
}
