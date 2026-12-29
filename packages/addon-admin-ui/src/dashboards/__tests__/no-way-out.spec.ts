/**
 * Nothing under `dashboards/` leads out of the dashboards app: its source is read for whatever could
 * open another page. The app also runs where there is no other page, inside the phone app.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SKIPPED = new Set(['__tests__', '__fixtures__'])

function sourcesIn(folder: string): readonly string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : sourcesIn(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Where a page of the app may send: another of its pages, its first one, or one step back. */
const INSIDE = /^\s*(?:`\$\{)?(?:dashboardPath\(|(?:view\.)?base\b|-1\b)/

/** What the source of the weather data must be credited with, in a tab of its own. */
const CREDIT = { file: 'widgets/weather-parts.tsx', href: '{credit.url}' }

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** Every way out of one file, as it is written there. */
function waysOut(file: string, source: string): readonly string[] {
  const code = withoutComments(source)
  const all = (pattern: RegExp): readonly RegExpMatchArray[] => [...code.matchAll(pattern)]
  const leads = (pattern: RegExp): readonly string[] =>
    all(pattern).flatMap(([whole, target = '']) => (INSIDE.test(target) ? [] : [whole.trim()]))
  return [
    // The page of a device, its card in the admin, and the address bar.
    ...all(/\b(?:devicePath|useDeviceQuickDetailOpen|useHref|DeviceNameLink)\b/g).map(([w]) => w),
    ...all(/\bwindow\.(?:open|location)\b|\blocation\.(?:assign|replace|href)\b/g).map(([w]) => w),
    // Under another name its calls would not be read below.
    ...all(/^.*\buseNavigate\(\).*$/gm)
      .map(([line]) => line.trim())
      .filter((line) => line !== 'const navigate = useNavigate()'),
    ...leads(/\bnavigate\(([^\n]*)/g),
    ...leads(/<(?:Link|NavLink|Navigate)\b[^>]*?\bto=\{?([^\n]*)/g),
    ...all(/\bhref=(\S+)/g)
      .filter(([, href]) => file !== CREDIT.file || href !== CREDIT.href)
      .map(([w]) => w),
    ...all(/(['"`])\/(?!dashboards?\b)[\w:*-]+/g).map(([w]) => w),
  ]
}

describe('the dashboards app', () => {
  const files = sourcesIn(ROOT)

  it('has its source read', () => expect(files.length).toBeGreaterThan(100))

  it('leads nowhere outside itself', () => {
    const found = files.flatMap((path) => {
      const file = relative(ROOT, path)
      return waysOut(file, readFileSync(path, 'utf8')).map((way) => `${file}: ${way}`)
    })
    expect(found).toEqual([])
  })
})

it.each([
  ['a page of the admin', "void navigate('/devices/1')"],
  ['a built path', 'navigate(devicePath(id))'],
  ['a link', '<Link className="x" to={`/devices/${id}`}>'],
  ['a link over more lines', '<Link\n  key={id}\n  to="/system"\n>'],
  ['an anchor', '<a href="/devices">'],
  ['another name', 'const go = useNavigate()'],
  ['the address bar', "window.location.assign('x')"],
  ['the card of the admin', 'const open = useDeviceQuickDetailOpen()'],
] as const)('sees %s', (_what, source) => {
  expect(waysOut('view/One.tsx', source)).not.toEqual([])
})

it.each([
  'void navigate(dashboardPath(base, id), { replace: true })',
  'void navigate(`${dashboardPath(base, id)}?edit`)',
  'void navigate(base, { replace: true })',
  'void navigate(-1)',
  '<Link key={id} to={dashboardPath(base, id)}>',
  "path: '/dashboard/:id?/:pageId?'",
])('lets %s pass', (source) => expect(waysOut('view/One.tsx', source)).toEqual([]))
