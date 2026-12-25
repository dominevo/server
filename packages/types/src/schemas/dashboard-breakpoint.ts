import { z } from 'zod'

/** The sizes of screen a dashboard is laid out for. */
export const DashboardBreakpointSchema = z.enum(['phone', 'tablet', 'desktop'])
export type DashboardBreakpoint = z.infer<typeof DashboardBreakpointSchema>
