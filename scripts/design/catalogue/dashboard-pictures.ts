/**
 * One picture per dashboard entry, dark and light: the page of `dashboard-home.ts` in the harness of
 * `ui:shots`, and each widget cut out of it. Generated output, never committed.
 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import {
  FIRST_LOAD_TIMEOUT_MS,
  FROZEN_CLOCK,
  harnessUrl,
  withHarness,
} from '../../ui/shots/lib/run.js'
import type { DashboardEntry } from './dashboard-entries.js'
import { type CataloguePage, cataloguePages } from './dashboard-home.js'

const FIXTURES = ['dashboards-catalogue', 'dashboards', 'hero-switch-light', 'helpers']
/** The id the fake port gives the first dashboard. */
const DASHBOARD = 'dash1'
/** Wide enough for the twelve columns of a computer, each about as wide as one of a phone, and higher than the
 * highest widget: one that has to scroll is cut under the page's own bars. */
const VIEWPORT = { width: 1440, height: 1500 }
const THEMES = ['dark', 'light'] as const
/** Charts, lazy pictures and the fonts. */
const SETTLE_MS = 1500
const SEEN_MS = 150

type Theme = (typeof THEMES)[number]

export interface PicturesOptions {
  readonly entries: readonly DashboardEntry[]
  readonly out: string
  /** Only these widgets, when not all. */
  readonly widgets?: readonly string[] | undefined
  readonly log: (line: string) => void
}

async function openPage(page: Page, port: number, pageId: string, theme: Theme): Promise<void> {
  await page.clock.setFixedTime(new Date(FROZEN_CLOCK))
  await page.goto(
    harnessUrl(port, `/dashboard/${DASHBOARD}/${pageId}?dashboards=catalogue`, FIXTURES, theme),
  )
  await page.waitForSelector('[data-widget-id]', { timeout: FIRST_LOAD_TIMEOUT_MS })
  await page.waitForTimeout(SETTLE_MS)
}

interface PageRun extends PicturesOptions {
  readonly browser: Browser
  readonly port: number
  readonly theme: Theme
}

async function shootPage(run: PageRun, { pageId, widget, placed }: CataloguePage): Promise<void> {
  const { browser, port, theme, out, log } = run
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: theme,
    reducedMotion: 'reduce',
  })
  try {
    // tsx may wrap a named function in `__name(...)`; the page needs a no-op of it.
    await context.addInitScript('globalThis.__name = (f) => f')
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message.split('\n')[0] ?? error.message))
    await openPage(page, port, pageId, theme)
    for (const { entry, widgetId } of placed) {
      const picture = entry.entry.pictures.find(({ look }) => look === theme)
      if (!picture) throw new Error(`"${entry.entry.id}" has no ${theme} picture`)
      const cell = page.locator(`[data-widget-id="${widgetId}"]`)
      await cell.scrollIntoViewIfNeeded()
      // What is read only once it is seen.
      await page.waitForTimeout(SEEN_MS)
      await cell.screenshot({ path: path.join(out, `${picture.name}.png`) })
    }
    const missing = await page.evaluate(() => {
      const asked: unknown = Reflect.get(window, '__uiShotsMissing')
      return asked instanceof Set ? [...asked].map(String).toSorted() : []
    })
    log(
      `  ${widget} ${theme}: ${placed.length} pictures${missing.length > 0 ? `, no sample for ${missing.join(', ')}` : ''}${errors.length > 0 ? `, page errors: ${errors.join(' | ')}` : ''}`,
    )
  } finally {
    await context.close()
  }
}

export async function takeDashboardPictures(options: PicturesOptions): Promise<void> {
  const { entries, out, widgets } = options
  mkdirSync(out, { recursive: true })
  const pages = cataloguePages(entries).filter(({ widget }) => widgets?.includes(widget) ?? true)
  await withHarness(0, async (browser, port) => {
    for (const theme of THEMES) {
      for (const page of pages) await shootPage({ ...options, browser, port, theme }, page)
    }
  })
}
