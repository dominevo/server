/**
 * `ui:shots --hub`: the argument rules that keep a live-hub run explicit and
 * addon-scoped, and the ffmpeg command the contact sheets are built with.
 */
import { describe, expect, it } from 'vitest'
import { isHubMode, parseHubArgs } from '../ui/shots/lib/hub-args.js'
import type { Measurement } from '../ui/shots/lib/measure.js'
import type { ShotRecord } from '../ui/shots/lib/report.js'
import { isViewerMode, parseViewerArgs } from '../ui/shots/lib/viewer-args.js'
import { planSheets, sheetArgs } from '../ui/shots/lib/sheets.js'

const ROOT = '/repo'
const HUB = 'https://192.168.1.50:4443'

describe('hub mode arguments', () => {
  it('is selected by --hub only', () => {
    expect(isHubMode(['--hub', HUB])).toBe(true)
    expect(isHubMode([`--hub=${HUB}`])).toBe(true)
    expect(isHubMode(['--route', '/x'])).toBe(false)
  })

  it('refuses --hub without --route', () => {
    const r = parseHubArgs(['--hub', HUB], ROOT)
    expect(r).toEqual({ error: '--hub needs at least one --route' })
  })

  it('refuses a route outside /addon/ unless --any-route', () => {
    const refused = parseHubArgs(['--hub', HUB, '--route', '/system/identity'], ROOT)
    expect('error' in refused && refused.error).toContain('/addon/')
    const allowed = parseHubArgs(['--hub', HUB, '--route', '/system/identity', '--any-route'], ROOT)
    expect('error' in allowed).toBe(false)
  })

  it('derives the credential file stem from the hub and adds the audit viewports', () => {
    const r = parseHubArgs(['--hub', HUB, '--route', '/addon/series-scraper', '--audit'], ROOT)
    if ('error' in r) throw new Error(r.error)
    expect(r.hubKey).toBe('192.168.1.50_4443')
    expect(r.viewports.map((v) => v.width)).toEqual([1440, 390, 360, 320])
  })

  it('defaults to desktop and phone, light and dark', () => {
    const r = parseHubArgs(['--hub', HUB, '--route', '/addon/a/b'], ROOT)
    if ('error' in r) throw new Error(r.error)
    expect(r.viewports.map((v) => v.width)).toEqual([1440, 390])
    expect(r.themes).toEqual(['light', 'dark'])
  })

  it('refuses an http hub: the login would cross the network in clear text', () => {
    const r = parseHubArgs(['--hub', 'http://192.168.1.50:4443', '--route', '/addon/a'], ROOT)
    expect('error' in r && r.error).toContain('https')
  })

  it('refuses a flag fixture mode owns', () => {
    const r = parseHubArgs(['--hub', HUB, '--route', '/addon/a', '--fixtures', 'x'], ROOT)
    expect('error' in r).toBe(true)
  })
})

const MEASUREMENT: Measurement = {
  overflowDoc: 0,
  overflowMain: 0,
  wide: [],
  sticky: { measured: false, total: 0, pinned: 0, unpinned: [], checked: [] },
}

describe('contact sheets', () => {
  const vp = (name: string, width: number) => ({ name, width, height: 800 })
  const shot = (name: string, width: number, theme: 'light' | 'dark'): ShotRecord => ({
    route: '/addon/a/b',
    theme,
    viewport: vp(name, width),
    image: `${name}-${theme}.png`,
    measurement: MEASUREMENT,
    missingFixtures: [],
    pageErrors: [],
  })

  it('two inputs use hstack, four use hstack=inputs=4, one is a 1100 wide scale', () => {
    const two = sheetArgs({ output: 'o.png', inputs: ['a.png', 'b.png'] })
    expect(two).toContain('[0]scale=-2:1100[s0];[1]scale=-2:1100[s1];[s0][s1]hstack')
    const four = sheetArgs({ output: 'o.png', inputs: ['a', 'b', 'c', 'd'] })
    expect(four.join(' ')).toContain('hstack=inputs=4')
    expect(sheetArgs({ output: 'o.png', inputs: ['a.png'] })).toContain('scale=1100:-2')
  })

  it('plans one phone sheet (360 added by --audit) and one desktop sheet', () => {
    const shots = [
      shot('desktop', 1440, 'light'),
      shot('desktop', 1440, 'dark'),
      shot('phone', 390, 'light'),
      shot('phone', 390, 'dark'),
      shot('phone-360', 360, 'light'),
      shot('phone-360', 360, 'dark'),
    ]
    const plans = planSheets(shots, '/out')
    expect(plans.map((p) => p.inputs.length)).toEqual([4, 1])
    expect(planSheets(shots.slice(0, 4), '/out').map((p) => p.inputs.length)).toEqual([2, 1])
  })
})

describe('viewer mode arguments', () => {
  it('is selected by --viewer only', () => {
    expect(isViewerMode(['--viewer', 'dist'])).toBe(true)
    expect(isViewerMode(['--viewer=dist'])).toBe(true)
    expect(isViewerMode(['--hub', HUB])).toBe(false)
  })

  it('needs a hub and a route, and accepts any route', () => {
    expect(parseViewerArgs(['--viewer', 'dist', '--route', '/cameras'], ROOT)).toEqual({
      error: '--viewer needs --hub <url>: the viewer shows data from a hub',
    })
    expect(parseViewerArgs(['--viewer', 'dist', '--hub', HUB], ROOT)).toEqual({
      error: '--hub needs at least one --route',
    })
    const r = parseViewerArgs(['--viewer', '/x/dist', '--hub', HUB, '--route', '/cameras'], ROOT)
    if ('error' in r) throw new Error(r.error)
    expect(r.viewerDir).toBe('/x/dist')
    expect(r.hubKey).toBe('192.168.1.50_4443')
    expect(r.routes).toEqual(['/cameras'])
  })

  it('refuses a clear-text hub like hub mode does', () => {
    const r = parseViewerArgs(['--viewer', 'd', '--hub', 'http://h:1', '--route', '/a'], ROOT)
    expect('error' in r && r.error).toContain('https')
  })
})
