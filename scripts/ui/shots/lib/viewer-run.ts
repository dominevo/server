/**
 * The `ui:shots --viewer` run: serve a viewer Expo web export from a local
 * static server, sign in through the hub's admin-ui login form (proxied on the
 * same local origin) to the dev hub named by `--hub` as the `agent-admin` test
 * user, then navigate and shoot.
 *
 * Credential handling is the hub mode's (`hub-trust.ts`): the password is read
 * from `~/.dominevo/<host>_<port>.agent-admin.pw` here and goes only into the
 * login form — never argv, env, a log, a report or a screenshot.
 */
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as https from 'node:https'
import * as path from 'node:path'
import type { Browser, BrowserContext } from 'playwright'
import type { Theme, Viewport } from './args.js'
import {
  defaultDominevoDir,
  loginAs,
  readPassword,
  redact,
  TEST_USER,
  trustedSpkiList,
} from './hub-trust.js'
import { measureInPage, scrollForSticky, stickyProbe, summarizeMeasure } from './measure.js'
import {
  CRASH_PREFIX,
  SIGNED_OUT_PREFIX,
  imageName,
  parseShotsReport,
  renderReport,
  type ShotRecord,
  type ShotsReport,
} from './report.js'
import { INSTALL_HINT, type RunResult } from './run.js'
import { buildSheets } from './sheets.js'
import type { ViewerShotsArgs } from './viewer-args.js'

/** The viewer's stored theme preference and its "What's new" seen marker. */
const VIEWER_THEME_KEY = 'v2.theme'
const WHATS_NEW_KEY = 'dominevo.v2.whats-new.seen'
const LOGIN_TIMEOUT_MS = 30_000
const STICKY_SETTLE_MS = 250
const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

/** Where a viewer export built with `EXPO_PUBLIC_WEB_BASE_PATH=/viewer` is mounted. */
export const VIEWER_MOUNT = '/viewer/dominevo'

export interface HubProxyTarget {
  readonly hub: URL
  /** The hub's CA (PEM): the only trust anchor for the proxied connection. */
  readonly ca: Buffer
}

/** The only part of an incoming message the header rewrites read. */
export type MessageHeaders = Pick<http.IncomingMessage, 'headers'>

/** Request headers for the hub: the proxy's own origin is replaced by the hub's. */
export function hubHeaders(req: MessageHeaders, hub: URL, local: string): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...req.headers, host: hub.host }
  for (const name of ['origin', 'referer']) {
    const v = req.headers[name]
    if (typeof v === 'string') headers[name] = v.split(local).join(hub.origin)
  }
  return headers
}

/** Response headers for the browser: cookies lose their Domain, redirects stay on the proxy. */
export function browserHeaders(
  res: MessageHeaders,
  hub: URL,
  local: string,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...res.headers }
  const cookies = res.headers['set-cookie']
  if (cookies !== undefined) {
    headers['set-cookie'] = cookies.map((c) => c.replace(/;\s*Domain=[^;]*/i, ''))
  }
  const location = res.headers.location
  if (typeof location === 'string') headers.location = location.split(hub.origin).join(local)
  return headers
}

/** Where a request to the local origin goes: the export, the hub, or nowhere (malformed). */
export type StaticRoute =
  | { readonly kind: 'static'; readonly file: string }
  | { readonly kind: 'proxy' }
  | { readonly kind: 'bad' }

/**
 * Route a request URL: under `VIEWER_MOUNT` it maps to a file inside `root`
 * (a path escaping `root` maps to `root` itself, so the caller serves the
 * single-page fallback); anything else is proxied; a malformed escape is `bad`.
 */
export function staticRoute(root: string, rawUrl: string): StaticRoute {
  let urlPath: string
  try {
    urlPath = decodeURIComponent(rawUrl.split('?')[0] ?? '/')
  } catch {
    return { kind: 'bad' }
  }
  if (urlPath !== VIEWER_MOUNT && !urlPath.startsWith(`${VIEWER_MOUNT}/`)) return { kind: 'proxy' }
  const file = path.resolve(root, `.${urlPath.slice(VIEWER_MOUNT.length)}`)
  const inside = file === root || file.startsWith(`${root}${path.sep}`)
  return { kind: 'static', file: inside ? file : root }
}

/**
 * One local origin that looks like a hub-served viewer: `/viewer/dominevo/*` is
 * the export (single-page fallback) and everything else, websocket upgrades
 * included, is proxied to the hub, so the admin session cookie is same-origin.
 */
export function serveViewer(
  dir: string,
  target: HubProxyTarget,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const root = path.resolve(dir)
  const { hub, ca } = target
  let local = ''
  const upstream = (req: http.IncomingMessage): https.RequestOptions => ({
    host: hub.hostname,
    port: hub.port === '' ? 443 : Number(hub.port),
    method: req.method,
    path: req.url,
    ca,
    headers: hubHeaders(req, hub, local),
  })
  const server = http.createServer((req, res) => {
    const route = staticRoute(root, req.url ?? '/')
    if (route.kind === 'bad') {
      res.writeHead(400)
      res.end()
      return
    }
    if (route.kind === 'static') {
      const found = fs.existsSync(route.file) && fs.statSync(route.file).isFile()
      const target = found ? route.file : path.join(root, 'index.html')
      res.setHeader('Content-Type', MIME[path.extname(target)] ?? 'application/octet-stream')
      fs.createReadStream(target).pipe(res)
      return
    }
    const out = https.request(upstream(req), (up) => {
      res.writeHead(up.statusCode ?? 502, browserHeaders(up, hub, local))
      up.pipe(res)
    })
    out.on('error', () => {
      res.writeHead(502)
      res.end()
    })
    req.pipe(out)
  })
  server.on('clientError', (_e, socket) => socket.destroy())
  server.on('upgrade', (req, socket, head) => {
    const out = https.request(upstream(req))
    out.on('upgrade', (up, upSocket, upHead) => {
      const lines = Object.entries(up.headers).flatMap(([k, v]) =>
        (Array.isArray(v) ? v : [v ?? '']).map((x) => `${k}: ${x}`),
      )
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`)
      if (upHead.length > 0) socket.write(upHead)
      upSocket.on('error', () => socket.destroy())
      socket.on('error', () => upSocket.destroy())
      upSocket.pipe(socket)
      socket.pipe(upSocket)
    })
    socket.on('error', () => out.destroy())
    out.on('response', () => socket.destroy())
    out.on('error', () => socket.destroy())
    out.end(head)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr === null || typeof addr === 'string') {
        reject(new Error('static server has no port'))
        return
      }
      local = `http://localhost:${addr.port}`
      resolve({
        origin: local,
        close: () => new Promise<void>((r) => server.close(() => r())),
      })
    })
  })
}

/** The viewer's own sign-in and server-picking screens, under the mount. */
const SIGNED_OUT_ROUTES: readonly string[] = ['/auth', '/connect', '/add-server', '/enroll']

/**
 * True when the browser ended on a screen that asks to sign in instead of the
 * route asked for — the shot would measure the login form and pass.
 */
export function signedOutAt(pathname: string): boolean {
  if (pathname === '/' || pathname === '/login') return true
  if (!pathname.startsWith(VIEWER_MOUNT)) return false
  const inner = pathname.slice(VIEWER_MOUNT.length)
  return SIGNED_OUT_ROUTES.some((r) => inner === r || inner.startsWith(`${r}/`))
}

/** The signed-in browser state every shot starts from (cookies + storage). */
type SessionState = Awaited<ReturnType<BrowserContext['storageState']>>

/**
 * Sign in ONCE through the hub's admin-ui form on the local origin and keep the
 * session: the hub rate-limits logins, and a login per shot locked a run out
 * after about eleven shots.
 */
async function signIn(browser: Browser, origin: string, password: string): Promise<SessionState> {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const page = await ctx.newPage()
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
    return await ctx.storageState()
  } finally {
    await ctx.close()
  }
}

async function shoot(
  browser: Browser,
  args: ViewerShotsArgs,
  origin: string,
  password: string,
  session: SessionState,
  route: string,
  viewport: Viewport,
  theme: Theme,
): Promise<ShotRecord> {
  const ctx = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    serviceWorkers: 'block',
    storageState: session,
  })
  try {
    await ctx.addInitScript('globalThis.__name = (f) => f')
    await ctx.addInitScript(
      ({ key, mode, seen }) => {
        try {
          localStorage.setItem(key, mode)
          localStorage.setItem(seen, '9999.0.0')
        } catch {
          /* storage blocked */
        }
      },
      { key: VIEWER_THEME_KEY, mode: theme, seen: WHATS_NEW_KEY },
    )
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (e) =>
      pageErrors.push(redact(e.message.split('\n')[0] ?? e.message, password)),
    )
    // The viewer exchanges the same-origin admin cookie for its own session.
    await page.goto(`${origin}${VIEWER_MOUNT}${route}`)
    await page.waitForTimeout(args.wait)
    const landed = new URL(page.url()).pathname
    if (signedOutAt(landed)) pageErrors.push(`${SIGNED_OUT_PREFIX}: landed on ${landed}`)
    const crashed = await page.getByText('Something went wrong while drawing the screen').count()
    if (crashed > 0) {
      const detail = await page.locator('text=/TypeError|Error:/').first().textContent()
      pageErrors.push(`${CRASH_PREFIX}: ${redact(detail ?? 'unknown', password)}`)
    }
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

export async function runViewerShots(
  args: ViewerShotsArgs,
  root: string,
  commit: string,
  log: (line: string) => void,
): Promise<RunResult> {
  if (!fs.existsSync(path.join(args.viewerDir, 'index.html'))) {
    throw new Error(
      `--viewer: no index.html in ${args.viewerDir} (run \`npx expo export --platform web\` there)`,
    )
  }
  const beforeFile = args.compare === null ? null : path.join(args.compare, 'report.json')
  if (beforeFile !== null && !fs.existsSync(beforeFile)) {
    throw new Error(`--compare: no report.json in ${args.compare}`)
  }
  const before = beforeFile === null ? null : parseShotsReport(fs.readFileSync(beforeFile, 'utf8'))
  const { chromium } = await import('playwright')
  if (!fs.existsSync(chromium.executablePath())) throw new Error(INSTALL_HINT)
  log(
    `viewer: ${args.viewerDir} → hub ${args.hub.origin} (user ${TEST_USER}; navigate and screenshot only)`,
  )
  const password = readPassword(args.hubKey, log)
  // Verified once up front (chain + address); the browser only ever talks to the local proxy.
  await trustedSpkiList(args.hub, args.hubKey)
  const ca = fs.readFileSync(path.join(defaultDominevoDir(), `${args.hubKey}.ca.pem`))
  const site = await serveViewer(args.viewerDir, { hub: args.hub, ca })
  const browser = await chromium.launch()
  fs.mkdirSync(args.out, { recursive: true })
  for (const f of fs.readdirSync(args.out)) {
    if (f.endsWith('.png') || f === 'report.md' || f === 'report.json') {
      fs.rmSync(path.join(args.out, f))
    }
  }
  const shots: ShotRecord[] = []
  try {
    const session = await signIn(browser, site.origin, password).catch((err: unknown) => {
      throw new Error(redact(err instanceof Error ? err.message : String(err), password))
    })
    for (const route of args.routes) {
      for (const viewport of args.viewports) {
        for (const theme of args.themes) {
          const s = await shoot(
            browser,
            args,
            site.origin,
            password,
            session,
            route,
            viewport,
            theme,
          ).catch((err: unknown) => {
            throw new Error(redact(err instanceof Error ? err.message : String(err), password))
          })
          const m = s.measurement
          log(
            `  ${route} ${viewport.name} ${theme}: overflow doc=${m.overflowDoc} main=${m.overflowMain ?? '—'} wide=${m.wide.length}${s.pageErrors.length > 0 ? ` errors=${s.pageErrors.length}` : ''}`,
          )
          shots.push(s)
        }
      }
    }
  } finally {
    await browser.close()
    await site.close()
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
