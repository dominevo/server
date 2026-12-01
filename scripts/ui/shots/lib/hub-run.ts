/**
 * The `ui:shots --hub` run: log in to ONE explicitly named dev hub as the
 * `agent-admin` test user, then only navigate and screenshot an addon page —
 * the backend is real, so nothing here clicks anything that writes.
 *
 * The password is read from `~/.dominevo/<host>_<port>.agent-admin.pw` inside
 * this file and goes only into the login form: never argv, env, a log, a
 * report or a screenshot (the login page is never shot).
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Browser } from 'playwright'
import type { Theme, Viewport } from './args.js'
import type { HubShotsArgs } from './hub-args.js'
import { loginAs, readPassword, redact, TEST_USER, trustedSpkiList } from './hub-trust.js'
import { measureInPage, scrollForSticky, stickyProbe, summarizeMeasure } from './measure.js'
import {
  imageName,
  parseShotsReport,
  renderReport,
  type ShotRecord,
  type ShotsReport,
} from './report.js'
import { INSTALL_HINT, type RunResult } from './run.js'
import { buildSheets } from './sheets.js'

const THEME_KEY = 'dominevo-theme-mode'
const LOGIN_TIMEOUT_MS = 30_000
const STICKY_SETTLE_MS = 250

async function shoot(
  browser: Browser,
  args: HubShotsArgs,
  password: string,
  route: string,
  viewport: Viewport,
  theme: Theme,
): Promise<ShotRecord> {
  // A fresh context per shot: cold cache, and no service worker may serve a stale remote.
  const ctx = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    serviceWorkers: 'block',
  })
  try {
    await ctx.addInitScript('globalThis.__name = (f) => f')
    await ctx.addInitScript(
      ({ key, mode }) => {
        try {
          localStorage.setItem(key, mode)
        } catch {
          /* storage blocked */
        }
      },
      { key: THEME_KEY, mode: theme },
    )
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e) =>
      pageErrors.push(redact(e.message.split('\n')[0] ?? e.message, password)),
    )
    const origin = args.hub.origin
    await page.goto(`${origin}/`)
    const username = page.getByPlaceholder('Username')
    await loginAs(
      {
        fillUsername: (v) => username.fill(v),
        fillPassword: (v) => page.getByPlaceholder('Password').fill(v),
        submit: () => page.getByRole('button', { name: 'Log in' }).click(),
        formGone: () => username.waitFor({ state: 'detached', timeout: LOGIN_TIMEOUT_MS }),
      },
      TEST_USER,
      password,
    )
    await page.goto(`${origin}${route}`)
    await page
      .waitForSelector('main', { timeout: LOGIN_TIMEOUT_MS })
      .catch(() => pageErrors.push('no <main> rendered'))
    await page.waitForTimeout(args.wait)
    const image = imageName(route, viewport, theme)
    await page.screenshot({ path: path.join(args.out, image) })
    const raw = await page.evaluate(measureInPage)
    const before = await page.evaluate(stickyProbe, 'mark' as const)
    const scrolled = await page.evaluate(scrollForSticky)
    await page.waitForTimeout(STICKY_SETTLE_MS)
    const after = await page.evaluate(stickyProbe, 'read' as const)
    return {
      route,
      theme,
      viewport,
      image,
      measurement: summarizeMeasure({
        ...raw,
        sticky: { scrolled, before, after },
      }),
      missingFixtures: [],
      pageErrors,
    }
  } finally {
    await ctx.close()
  }
}

function readBefore(dir: string): ShotsReport {
  const file = path.join(dir, 'report.json')
  if (!fs.existsSync(file)) throw new Error(`--compare: no report.json in ${dir}`)
  return parseShotsReport(fs.readFileSync(file, 'utf8'))
}

export async function runHubShots(
  args: HubShotsArgs,
  root: string,
  commit: string,
  log: (line: string) => void,
): Promise<RunResult> {
  const before = args.compare === null ? null : readBefore(args.compare)
  const { chromium } = await import('playwright')
  if (!fs.existsSync(chromium.executablePath())) throw new Error(INSTALL_HINT)
  log(`hub: ${args.hub.origin} (user ${TEST_USER}; read-only: navigate and screenshot only)`)
  const password = readPassword(args.hubKey, log)
  const launchArgs =
    args.hub.protocol === 'https:'
      ? [
          `--ignore-certificate-errors-spki-list=${(await trustedSpkiList(args.hub, args.hubKey)).join(',')}`,
        ]
      : []
  const browser = await chromium.launch({ args: launchArgs })
  fs.mkdirSync(args.out, { recursive: true })
  for (const f of fs.readdirSync(args.out)) {
    if (f.endsWith('.png') || f === 'report.md' || f === 'report.json') {
      fs.rmSync(path.join(args.out, f))
    }
  }
  const shots: ShotRecord[] = []
  try {
    for (const route of args.routes) {
      for (const viewport of args.viewports) {
        for (const theme of args.themes) {
          const s = await shoot(browser, args, password, route, viewport, theme).catch(
            (err: unknown) => {
              // Whatever a failed step says, the password never leaves this function.
              throw new Error(redact(err instanceof Error ? err.message : String(err), password))
            },
          )
          const m = s.measurement
          log(
            `  ${route} ${viewport.name} ${theme}: overflow doc=${m.overflowDoc} main=${m.overflowMain ?? '—'} wide=${m.wide.length} sticky=${m.sticky.measured ? `${m.sticky.pinned}/${m.sticky.total}` : 'n/a'}${s.pageErrors.length > 0 ? ` errors=${s.pageErrors.length}` : ''}`,
          )
          shots.push(s)
        }
      }
    }
  } finally {
    await browser.close()
  }
  for (const f of buildSheets(shots, args.out, log)) log(`  sheet: ${path.relative(root, f)}`)
  const report: ShotsReport = {
    label: args.label,
    createdAt: new Date().toISOString(),
    commit,
    fixtures: [],
    hub: args.hub.origin,
    shots,
  }
  fs.writeFileSync(path.join(args.out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  const markdownPath = path.join(args.out, 'report.md')
  const compare =
    before === null || args.compare === null
      ? undefined
      : { before, beforeDir: path.relative(args.out, args.compare) || '.' }
  fs.writeFileSync(markdownPath, renderReport(report, compare))
  return { report, markdownPath }
}
