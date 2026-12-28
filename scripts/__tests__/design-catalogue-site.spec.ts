import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { builtDrawings, readApproved } from '../design/catalogue/approved.js'
import type { CatalogueEntry } from '../design/catalogue/model.js'
import { siteWidgets } from '../design/catalogue/site-model.js'
import { tokensCss, writeSite } from '../design/catalogue/site-write.js'

const ROOT = path.resolve(import.meta.dirname, '../..')

/** The start of a PNG, which is all the site reads of one. */
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

const entry = (over: Partial<CatalogueEntry>): CatalogueEntry => ({
  id: 'dashboard_battery_plain_2x1',
  system: 'dashboard',
  widget: 'dashboard_battery',
  widgetName: 'Battery',
  group: 'Sizes',
  name: '2 × 1',
  use: 'choose',
  sheet: false,
  pictures: [
    { look: 'dark', name: 'battery--dark' },
    { look: 'light', name: 'battery--light' },
  ],
  ...over,
})
const DRAWING = {
  system: 'dashboard',
  widget: 'battery',
  name: 'Large, with a <ring>',
  approved: '2026-12-01',
  pictures: [{ look: 'dark', file: 'ring.png' }],
  becomes: 'dashboard_battery_plain_4x4',
}

let dir = ''
const at = (...parts: readonly string[]): string => path.join(dir, ...parts)

function file(name: string, content: string | Buffer): void {
  mkdirSync(path.dirname(at(name)), { recursive: true })
  writeFileSync(at(name), content)
}

function drawing(over: object = {}): void {
  file('design/7/approved/ring.json', JSON.stringify({ ...DRAWING, ...over }))
  file('design/7/approved/ring.png', png(400, 200))
}

const write = (entries: readonly CatalogueEntry[]) =>
  writeSite({
    root: ROOT,
    out: at('site'),
    entries,
    approved: readApproved(at('design')),
    pictures: { dashboard: at('dash'), native: at('native') },
    made: '2026-12-28',
    commit: 'abc1234',
  })

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'catalogue-spec-'))
  mkdirSync(at('design'))
  file('dash/battery--dark.png', png(450, 188))
  file('dash/battery--light.png', png(450, 188))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('the approved drawings (planning#1716)', () => {
  it('reads each with its issue, and passes over what is not one', () => {
    drawing()
    file('design/8/proposal/other.json', '{}')
    expect(readApproved(at('design'))).toMatchObject([
      { id: 'approved_7_ring', issue: 7, name: DRAWING.name },
    ])
  })

  it('refuses one that says something wrong, and names the file', () => {
    drawing({ approved: 'yesterday' })
    expect(() => readApproved(at('design'))).toThrow(/ring\.json is not an approved drawing/)
    drawing({ pictures: [{ look: 'dark', file: 'lost.png' }] })
    expect(() => readApproved(at('design'))).toThrow(/"lost\.png", which is not beside it/)
  })

  it('does not take a directory that is not there for nothing approved', () => {
    expect(() => readApproved(at('nowhere'))).toThrow(/is not there/)
  })

  it('finds those the code draws by now', () => {
    drawing()
    const drawings = readApproved(at('design'))
    expect(builtDrawings(drawings, new Set(['dashboard_battery_plain_2x1']))).toEqual([])
    expect(builtDrawings(drawings, new Set([DRAWING.becomes]))).toHaveLength(1)
  })
})

describe('the site (planning#1716)', () => {
  it('stands an approved drawing beside what the app draws, first, with its issue and date', () => {
    drawing()
    const { page } = write([entry({})])
    const html = readFileSync(page, 'utf8')
    expect(html.match(/<section class="widget"/g)).toHaveLength(1)
    expect(html).toContain('Approved, not built yet</span> #7, <time>2026-12-01</time>')
    expect(html).toContain('Large, with a &lt;ring&gt;')
    expect(html).not.toContain('<ring>')
    expect(html.indexOf('id="approved_7_ring"')).toBeLessThan(html.indexOf(`id="${entry({}).id}"`))
    expect(existsSync(at('site/pictures/approved/7/ring.png'))).toBe(true)
  })

  it('makes a widget of its own for a drawing of a new one, on a system without any', () => {
    drawing({ system: 'android', widget: 'Doorbell' })
    const html = readFileSync(write([entry({})]).page, 'utf8')
    expect(html).toContain('data-system="android" data-widget="doorbell"')
    expect(html).not.toContain('has no widget in the code yet')
  })

  it('folds the limit cases after the variants', () => {
    const limit = entry({ id: 'low', name: 'Nearly empty', use: 'limit' })
    const html = readFileSync(write([limit, entry({})]).page, 'utf8')
    const fold = html.indexOf('<details class="folded">')
    expect(html.indexOf(`id="${entry({}).id}"`)).toBeLessThan(fold)
    expect(html.indexOf('id="low"')).toBeGreaterThan(fold)
  })

  it('shows every entry once', () => {
    const widgets = siteWidgets({
      entries: [entry({}), entry({ id: 'phone', system: 'iphone' })],
      approved: [],
      pictureOf: (_, name, look) => ({ look, href: name, width: 1, height: 1 }),
      approvedPictureOf: (_, name, look) => ({ look, href: name, width: 1, height: 1 }),
    })
    expect(widgets.map(({ system, slug }) => `${system}/${slug}`)).toEqual([
      'dashboard/battery',
      'iphone/battery',
    ])
    expect(widgets.flatMap(({ entries }) => entries)).toHaveLength(2)
  })

  it('says a picture is missing on the page and in the answer', () => {
    rmSync(at('dash/battery--light.png'))
    const result = write([entry({})])
    expect(result).toMatchObject({
      pictures: 1,
      missing: ['pictures/dashboard/battery--light.png'],
    })
    expect(readFileSync(result.page, 'utf8')).toContain('No picture in this run')
  })

  it('writes over an earlier catalogue, and never over anything else', () => {
    write([entry({})])
    write([])
    expect(existsSync(at('site/pictures'))).toBe(false)
    rmSync(at('site/catalogue.json'))
    expect(() => write([])).toThrow(/is not a design catalogue/)
  })

  it('takes its colours from the theme, which has no Tailwind left in it', () => {
    const css = readFileSync(path.join(ROOT, 'scripts/design/catalogue/page/catalogue.css'), 'utf8')
    const theme = readFileSync(
      path.join(ROOT, 'packages/ui-library/src/tailwind/dominevo-theme.css'),
      'utf8',
    )
    const tokens = tokensCss(theme)
    expect(tokens).not.toContain('@theme')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
    const used = [...css.matchAll(/var\((--(?:color|text)-[a-z-]+)\)/g)].map(([, name]) => name)
    expect(used.length).toBeGreaterThan(0)
    expect(used.filter((name) => !tokens.includes(`${name}:`))).toEqual([])
  })
})
