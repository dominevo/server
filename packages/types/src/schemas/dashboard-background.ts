/**
 * The background of a dashboard page (planning#1696): a named preset the client draws from its own
 * theme tokens, with a dark and a light form. The document names one; no colour lives here.
 */
export const DASHBOARD_BACKGROUNDS = ['mist', 'dawn', 'dusk', 'meadow', 'slate', 'sand'] as const
export type DashboardBackground = (typeof DASHBOARD_BACKGROUNDS)[number]

/** Characters of the stored name. */
export const DASHBOARD_BACKGROUND_LENGTH = 64

/** The preset of a page, or `null` for none and for a name this version does not know. */
export const dashboardBackgroundOf = (page: {
  readonly background?: string | undefined
}): DashboardBackground | null =>
  DASHBOARD_BACKGROUNDS.find((preset) => preset === page.background) ?? null
