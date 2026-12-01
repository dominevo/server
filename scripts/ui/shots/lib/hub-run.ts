/**
 * The `ui:shots --hub` run: log in to ONE explicitly named dev hub as the
 * `agent-admin` test user, then only navigate and screenshot an addon page —
 * the backend is real, so nothing here clicks anything that writes.
 *
 * The password is read from `~/.dominevo/<host>_<port>.agent-admin.pw` inside
 * this file and goes only into the login form: never argv, env, a log, a
 * report or a screenshot (the login page is never shot).
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import * as tls from 'node:tls'
import type { Browser } from 'playwright'
import type { Theme, Viewport } from './args.js'
import type { HubShotsArgs } from './hub-args.js'
import { measureInPage, scrollForSticky, stickyProbe, summarizeMeasure } from './measure.js'
import { imageName, renderReport, type ShotRecord, type ShotsReport } from './report.js'
import { INSTALL_HINT, type RunResult } from './run.js'
import { buildSheets } from './sheets.js'

const TEST_USER = 'agent-admin'
const THEME_KEY = 'dominevo-theme-mode'
const LOGIN_TIMEOUT_MS = 30_000
const STICKY_SETTLE_MS = 250
const TLS_PROBE_TIMEOUT_MS = 10_000

function dominevoFile(hubKey: string, suffix: string): string {
  return path.join(os.homedir(), '.dominevo', `${hubKey}.${suffix}`)
}

/** SHA-256 of a certificate's public key, base64: Chromium's `spki-list` format. */
export function spkiHash(cert: crypto.X509Certificate): string {
  const der = cert.publicKey.export({ type: 'spki', format: 'der' })
  return crypto.createHash('sha256').update(der).digest('base64')
}

/**
 * Trust the hub's CA without turning verification off: Node verifies the hub's
 * leaf against the CA file first, then Chromium is told to accept exactly the
 * keys of that verified chain (`--ignore-certificate-errors-spki-list`).
 */
async function trustedSpkiList(args: HubShotsArgs): Promise<string[]> {
  const caFile = dominevoFile(args.hubKey, 'ca.pem')
  if (!fs.existsSync(caFile)) {
    throw new Error(`no CA for this hub: ${caFile} is missing (https hubs need it)`)
  }
  const caPem = fs.readFileSync(caFile)
  const hashes = [spkiHash(new crypto.X509Certificate(caPem))]
  const port = Number(args.hub.port !== '' ? args.hub.port : 443)
  await new Promise<void>((resolve, reject) => {
    const socket = tls.connect(
      {
        host: args.hub.hostname,
        port,
        ca: caPem,
        ...(net.isIP(args.hub.hostname) === 0 ? { servername: args.hub.hostname } : {}),
        checkServerIdentity: () => undefined,
      },
      () => {
        if (!socket.authorized) {
          reject(
            new Error(
              `the hub certificate does not chain to ${caFile}: ${String(socket.authorizationError)}`,
            ),
          )
        } else {
          const leaf = socket.getPeerX509Certificate()
          if (leaf !== undefined) hashes.push(spkiHash(leaf))
          resolve()
        }
        socket.end()
      },
    )
    socket.setTimeout(TLS_PROBE_TIMEOUT_MS, () => {
      socket.destroy()
      reject(new Error('timed out reaching the hub for the certificate check'))
    })
    socket.on('error', reject)
  })
  return hashes
}

function readPassword(hubKey: string): string {
  const file = dominevoFile(hubKey, `${TEST_USER}.pw`)
  if (!fs.existsSync(file)) {
    throw new Error(
      `no ${TEST_USER} password file for this hub: create ${file} (a dev hub test user only)`,
    )
  }
  return fs.readFileSync(file, 'utf8').trim()
}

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
    page.on('pageerror', (e) => pageErrors.push(e.message.split('\n')[0] ?? e.message))
    const origin = args.hub.origin
    await page.goto(`${origin}/`)
    await page.getByPlaceholder('Username').fill(TEST_USER)
    await page.getByPlaceholder('Password').fill(password)
    await page.getByRole('button', { name: 'Log in' }).click()
    await page
      .getByPlaceholder('Username')
      .waitFor({ state: 'detached', timeout: LOGIN_TIMEOUT_MS })
      .catch(() => {
        throw new Error(`login as ${TEST_USER} failed on ${origin} (the form is still showing)`)
      })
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
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ShotsReport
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
  const password = readPassword(args.hubKey)
  const launchArgs =
    args.hub.protocol === 'https:'
      ? [`--ignore-certificate-errors-spki-list=${(await trustedSpkiList(args)).join(',')}`]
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
          const s = await shoot(browser, args, password, route, viewport, theme)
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
