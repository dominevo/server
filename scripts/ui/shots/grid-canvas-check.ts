#!/usr/bin/env tsx
/**
 * npm run ui:shots:grid -- [--only <text>] [--shots <dir>]
 *
 * Drives the dashboard grid (`GridCanvas`) in a real browser on its fixture page
 * (`harness/grid-canvas-preview.tsx`): drags, resizes, touch, keyboard. jsdom has no layout and no
 * scrolling, so a gesture is only proven here. Exit 1 when a check fails.
 *
 * After every gesture two things are judged besides its result: the page is drawn where the layout
 * model puts it, and nothing jumped on release (every frame is sampled from just before it).
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { SectionPos } from '@dominevo/types/client'
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright'
import {
  sectionBoxes,
  toPxRect,
  widgetBox,
} from '../../../packages/addon-admin-ui/src/dashboards/grid/geometry.js'

const HARNESS = path.resolve(import.meta.dirname, 'harness')
const PORT = 5197
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
/** A finger or a mouse never lands on the outermost pixel of a corner. */
const INSIDE = 4
const PX_TOLERANCE = 1.5
const SETTLE_MS = 450

interface Point {
  readonly x: number
  readonly y: number
}
interface Rect extends Point {
  readonly w: number
  readonly h: number
}
interface Facts {
  readonly columns: number
  readonly selectedId: string | null
  readonly calls: readonly (readonly unknown[])[]
  readonly sections: readonly SectionPos[]
}
type Boxes = Readonly<Record<string, Rect>>

interface Check {
  readonly name: string
  readonly device: 'desktop' | 'phone'
  readonly query?: string
  readonly run: (rig: Rig) => Promise<void>
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const near = (a: number, b: number, by = PX_TOLERANCE): boolean => Math.abs(a - b) <= by
const sameBox = (a: Rect, b: Rect): boolean =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h)
const show = (value: unknown): string => JSON.stringify(value)
const distance = (a: Rect, b: Rect): number => Math.hypot(a.x - b.x, a.y - b.y)

/** One open page and the hand that acts on it. */
class Rig {
  constructor(
    readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly touch: boolean,
  ) {}

  async facts(): Promise<Facts> {
    return JSON.parse((await this.page.locator('#grid-facts').textContent()) ?? '{}')
  }

  /** Every tile and section, in page coordinates. */
  boxes(): Promise<Boxes> {
    return this.page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>('[data-tile],[data-section-box]')].map((el) => {
          const r = el.getBoundingClientRect()
          const id = el.dataset['tile'] ?? el.dataset['sectionBox'] ?? ''
          return [id, { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }]
        }),
      ),
    )
  }

  async box(id: string): Promise<Rect> {
    const box = (await this.boxes())[id]
    assert(box !== undefined, `${id} is not drawn`)
    return box
  }

  async middle(id: string): Promise<Point> {
    const { x, y, w } = await this.box(id)
    // On the title: the middle of a tile may be its button.
    return { x: x + w / 2, y: y + 30 }
  }

  async corner(id: string, corner: string): Promise<Point> {
    const { x, y, w, h } = await this.box(id)
    return {
      x: corner.includes('w') ? x + INSIDE : x + w - INSIDE,
      y: corner.includes('n') ? y + INSIDE : y + h - INSIDE,
    }
  }

  private async finger(type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point): Promise<void> {
    const touchPoints = at ? [{ x: at.x, y: at.y }] : []
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  }

  async press(at: Point, holdMs = this.touch ? 600 : 0): Promise<void> {
    if (this.touch) await this.finger('touchStart', at)
    else {
      await this.page.mouse.move(at.x, at.y)
      await this.page.mouse.down()
    }
    await this.page.waitForTimeout(holdMs)
  }

  async travel(from: Point, to: Point, steps = 12): Promise<void> {
    for (let i = 1; i <= steps; i += 1) {
      const at = {
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      }
      if (this.touch) await this.finger('touchMove', at)
      else await this.page.mouse.move(at.x, at.y)
      await this.page.waitForTimeout(16)
    }
  }

  async lift(): Promise<void> {
    if (this.touch) await this.finger('touchEnd')
    else await this.page.mouse.up()
  }

  /** Lets go of `id`, samples every frame around it, and judges what was drawn. */
  async release(id: string): Promise<void> {
    await this.page.waitForTimeout(SETTLE_MS)
    await this.page.evaluate(() => {
      const frames: Record<string, { x: number; y: number }>[] = []
      const sample = (): void => {
        const frame: Record<string, { x: number; y: number }> = {}
        for (const el of document.querySelectorAll<HTMLElement>('[data-tile],[data-section-box]')) {
          const r = el.getBoundingClientRect()
          frame[el.dataset['tile'] ?? el.dataset['sectionBox'] ?? ''] = {
            x: r.x + scrollX,
            y: r.y + scrollY,
          }
        }
        frames.push(frame)
        if (frames.length < 60) requestAnimationFrame(sample)
      }
      Object.assign(window, { __gridFrames: frames })
      sample()
    })
    await this.lift()
    await this.page.waitForFunction(() => {
      const sampled: unknown = Reflect.get(window, '__gridFrames')
      return Array.isArray(sampled) && sampled.length >= 60
    })
    const frames: Boxes[] = await this.page.evaluate(() => Reflect.get(window, '__gridFrames'))
    await this.drawnAsTheModelSays()
    this.steadyAfterRelease(id, frames)
  }

  private steadyAfterRelease(held: string, frames: readonly Boxes[]): void {
    const last = frames.at(-1) ?? {}
    // A held section takes its tiles along.
    for (const [id, end] of Object.entries(last)) {
      const away = frames.map((frame) => (frame[id] ? distance(frame[id], end) : 0))
      if (id === held) {
        const back = away.findIndex((d, i) => i > 0 && d > (away[i - 1] ?? 0) + 2)
        assert(back < 0, `${id} went away from its place after release (frame ${back})`)
      } else if (!this.carried.has(id)) {
        const worst = Math.max(...away)
        assert(worst <= 2, `${id} jumped ${worst.toFixed(0)} px after release of ${held}`)
      }
    }
  }

  carried: ReadonlySet<string> = new Set()

  async drawnAsTheModelSays(): Promise<void> {
    const { sections, columns } = await this.facts()
    const drawn = await this.boxes()
    const canvas = await this.page.evaluate(() => {
      const r = document.querySelector('[data-grid-canvas]')?.getBoundingClientRect()
      return r ? { x: r.x + scrollX, y: r.y + scrollY, w: r.width } : null
    })
    assert(canvas !== null, 'no canvas')
    const frames = sectionBoxes(sections, columns, true)
    for (const pos of sections) {
      const frame = frames.get(pos.id)
      assert(frame !== undefined, `no box for ${pos.id}`)
      for (const [id, box] of [
        [pos.id, frame] as const,
        ...pos.widgets.map((item) => [item.id, widgetBox(frame, item, pos.w)] as const),
      ]) {
        const px = toPxRect(box, canvas.w)
        const want = { x: px.left + canvas.x, y: px.top + canvas.y, w: px.width, h: px.height }
        const got = drawn[id]
        assert(
          got !== undefined && sameBox(got, want),
          `${id} is drawn at ${show(got)}, the model says ${show(want)}`,
        )
      }
    }
  }

  async drag(id: string, by: Point): Promise<void> {
    const from = await this.middle(id)
    await this.press(from)
    await this.travel(from, { x: from.x + by.x, y: from.y + by.y })
    await this.release(id)
  }

  async pull(id: string, corner: string, by: Point): Promise<void> {
    const from = await this.corner(id, corner)
    await this.press(from, this.touch ? 80 : 0)
    await this.travel(from, { x: from.x + by.x, y: from.y + by.y })
    await this.release(id)
  }

  async lastCall(): Promise<readonly unknown[]> {
    const { calls } = await this.facts()
    assert(calls.length === 1, `expected one report, got ${show(calls)}`)
    return calls[0] ?? []
  }

  async placeOf(id: string): Promise<{ readonly section: string; readonly rect: number[] }> {
    for (const pos of (await this.facts()).sections) {
      const item = pos.widgets.find((other) => other.id === id)
      if (item) return { section: pos.id, rect: [item.x, item.y, item.w, item.h] }
    }
    throw new Error(`${id} is in no section`)
  }

  async sectionAt(id: string): Promise<number[]> {
    const pos = (await this.facts()).sections.find((other) => other.id === id)
    assert(pos !== undefined, `no section ${id}`)
    return [pos.x, pos.y, pos.w]
  }

  taps(id: string): Promise<string | null> {
    return this.page.locator(`[data-tile="${id}"] [data-taps]`).getAttribute('data-taps')
  }

  /** Presses the counter of a tile from a script: while editing a tile is inert to a real press. */
  giveState(id: string): Promise<void> {
    return this.page
      .locator(`[data-tile="${id}"] [data-taps]`)
      .evaluate((button) => button.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      .then(() => undefined)
  }

  scrollTop(): Promise<number> {
    return this.page.evaluate(() => scrollY)
  }
}

const equal = (got: unknown, want: unknown, what: string): void =>
  assert(show(got) === show(want), `${what}: got ${show(got)}, want ${show(want)}`)

const column = async (rig: Rig, id: string, w: number): Promise<number> => (await rig.box(id)).w / w

const CORNERS = [
  { corner: 'nw', by: { x: 1, y: 1 }, want: [1, 1, 5, 1], still: 'se' },
  { corner: 'ne', by: { x: -1, y: 1 }, want: [0, 1, 5, 1], still: 'sw' },
  { corner: 'sw', by: { x: 1, y: 1 }, want: [1, 0, 5, 3], still: 'ne' },
  { corner: 'se', by: { x: -1, y: 1 }, want: [0, 0, 5, 3], still: 'nw' },
] as const

const CHECKS: readonly Check[] = [
  {
    name: 'drag a tile inside its section',
    device: 'desktop',
    run: async (rig) => {
      const step = await column(rig, 'tile0101', 3)
      await rig.drag('tile0101', { x: step * 3, y: 104 })
      equal((await rig.lastCall()).slice(0, 3), ['moveWidget', 'tile0101', 'kitchen1'], 'report')
      equal((await rig.placeOf('tile0101')).rect, [3, 1, 3, 1], 'place')
    },
  },
  {
    name: 'drag a tile down past half of the one below',
    device: 'desktop',
    run: async (rig) => {
      await rig.drag('tile0101', { x: 0, y: 62 })
      equal((await rig.placeOf('tile0101')).rect, [0, 1, 3, 1], 'place')
      equal((await rig.placeOf('tile0103')).rect, [0, 0, 3, 1], 'the passed tile')
    },
  },
  {
    name: 'drag a tile and put it back: nothing changes',
    device: 'desktop',
    run: async (rig) => {
      const before = await rig.boxes()
      const from = await rig.middle('tile0101')
      const away = { x: from.x + 200, y: from.y + 150 }
      await rig.press(from)
      await rig.travel(from, away)
      await rig.travel(away, { x: from.x + 3, y: from.y + 3 })
      await rig.release('tile0101')
      equal(await rig.boxes(), before, 'boxes')
    },
  },
  {
    name: 'drag a tile to another section, state kept',
    device: 'desktop',
    run: async (rig) => {
      await rig.giveState('tile0101')
      await rig.giveState('tile0101')
      equal(await rig.taps('tile0101'), '2', 'taps before')
      const from = await rig.box('tile0101')
      const to = await rig.box('tile0108')
      await rig.drag('tile0101', { x: to.x - from.x, y: to.y - from.y })
      equal((await rig.lastCall()).slice(0, 3), ['moveWidget', 'tile0101', 'hallway3'], 'report')
      equal((await rig.placeOf('tile0101')).section, 'hallway3', 'section')
      equal(await rig.taps('tile0101'), '2', 'taps after')
    },
  },
  {
    name: 'drag a tile to a section beside, and back',
    device: 'desktop',
    run: async (rig) => {
      await rig.giveState('tile0103')
      const from = await rig.box('tile0103')
      const to = await rig.box('tile0107')
      await rig.drag('tile0103', { x: to.x - from.x, y: to.y - from.y })
      equal((await rig.placeOf('tile0103')).section, 'roomtwo2', 'section')
      const again = await rig.box('tile0103')
      await rig.drag('tile0103', { x: from.x - again.x, y: from.y - again.y })
      equal((await rig.placeOf('tile0103')).section, 'kitchen1', 'section after the way back')
      equal(await rig.taps('tile0103'), '1', 'taps after')
    },
  },
  ...CORNERS.map(
    ({ corner, by, want, still }): Check => ({
      name: `resize a tile from ${corner}`,
      device: 'desktop',
      query: 'select=tile0106',
      run: async (rig) => {
        const step = await column(rig, 'tile0106', 6)
        const before = await rig.corner('tile0106', still)
        await rig.pull('tile0106', corner, { x: by.x * step, y: by.y * 104 })
        equal((await rig.lastCall())[0], 'resizeWidget', 'report')
        equal((await rig.placeOf('tile0106')).rect, want, 'size')
        const after = await rig.corner('tile0106', still)
        assert(near(before.x, after.x) && near(before.y, after.y), 'the opposite corner moved')
      },
    }),
  ),
  {
    name: 'resize a section',
    device: 'desktop',
    run: async (rig) => {
      const step = await column(rig, 'hallway3', 6)
      rig.carried = new Set(['tile0108', 'tile0109'])
      await rig.pull('hallway3', 'se', { x: step * -2, y: 0 })
      equal((await rig.lastCall()).slice(0, 2), ['resizeSection', 'hallway3'], 'report')
      equal(await rig.sectionAt('hallway3'), [0, 3, 4], 'section')
    },
  },
  {
    name: 'move a section by its header',
    device: 'desktop',
    run: async (rig) => {
      const from = await rig.box('hallway3')
      const to = await rig.box('roomtwo2')
      const grip = { x: from.x + 120, y: from.y + 22 }
      rig.carried = new Set(['tile0108', 'tile0109'])
      await rig.press(grip)
      await rig.travel(grip, { x: grip.x + to.x - from.x, y: grip.y + to.y - from.y })
      await rig.release('hallway3')
      equal((await rig.lastCall()).slice(0, 2), ['moveSection', 'hallway3'], 'report')
      equal(await rig.sectionAt('hallway3'), [6, 0, 6], 'section')
    },
  },
  {
    name: 'escape cancels a drag',
    device: 'desktop',
    run: async (rig) => {
      const before = await rig.boxes()
      const from = await rig.middle('tile0101')
      await rig.press(from)
      await rig.travel(from, { x: from.x + 300, y: from.y + 100 })
      await rig.page.keyboard.press('Escape')
      await rig.lift()
      await rig.page.waitForTimeout(SETTLE_MS)
      equal((await rig.facts()).calls, [], 'reports')
      equal(await rig.boxes(), before, 'boxes')
    },
  },
  {
    name: 'a tap selects, a tap or a drag on a button does not press it',
    device: 'desktop',
    run: async (rig) => {
      const at = await rig.middle('tile0104')
      await rig.page.mouse.click(at.x, at.y)
      equal((await rig.facts()).selectedId, 'tile0104', 'selected')
      const button = await rig.page.locator('[data-tile="tile0101"] [data-taps]').boundingBox()
      assert(button !== null, 'no button')
      const from = { x: button.x + 10, y: button.y + 10 }
      await rig.page.mouse.click(from.x, from.y)
      equal((await rig.facts()).selectedId, 'tile0101', 'selected from its button')
      equal(await rig.taps('tile0101'), '0', 'taps after a press')
      await rig.press(from)
      await rig.travel(from, { x: from.x + 300, y: from.y })
      await rig.release('tile0101')
      equal((await rig.lastCall())[0], 'moveWidget', 'report')
      equal(await rig.taps('tile0101'), '0', 'taps')
    },
  },
  {
    name: 'view mode: nothing can be dragged',
    device: 'desktop',
    query: 'mode=view&select=tile0106',
    run: async (rig) => {
      const before = await rig.boxes()
      for (const from of [
        await rig.middle('tile0101'),
        await rig.corner('tile0106', 'se'),
        await rig.corner('hallway3', 'se'),
        await rig.corner('hallway3', 'nw'),
      ]) {
        await rig.press(from)
        await rig.travel(from, { x: from.x + 150, y: from.y + 120 })
        equal(await rig.boxes(), before, 'boxes')
        await rig.lift()
      }
      equal((await rig.facts()).calls, [], 'reports')
    },
  },
  {
    name: 'keyboard: arrows move, shift and arrows resize, focus and state stay',
    device: 'desktop',
    run: async (rig) => {
      await rig.giveState('tile0101')
      await rig.page.locator('[data-widget-id="tile0101"]').focus()
      const press = async (key: string): Promise<void> => {
        await rig.page.keyboard.press(key)
        await rig.page.waitForTimeout(SETTLE_MS)
        await rig.drawnAsTheModelSays()
      }
      await press('ArrowDown')
      equal((await rig.placeOf('tile0101')).rect, [0, 1, 3, 1], 'after down')
      await press('Shift+ArrowDown')
      equal((await rig.placeOf('tile0101')).rect, [0, 1, 3, 2], 'after shift down')
      await press('Shift+ArrowLeft')
      equal((await rig.placeOf('tile0101')).rect, [0, 1, 2, 2], 'after shift left')
      await press('ArrowUp')
      await press('ArrowUp')
      equal((await rig.placeOf('tile0101')).rect, [0, 0, 2, 2], 'at the top')
      for (let i = 0; i < 4; i += 1) await press('ArrowDown')
      assert((await rig.placeOf('tile0101')).section !== 'kitchen1', 'still in its section')
      equal(await rig.taps('tile0101'), '1', 'taps')
      const focused = await rig.page.evaluate(() =>
        document.activeElement?.getAttribute('data-widget-id'),
      )
      equal(focused, 'tile0101', 'focus')
    },
  },
  {
    name: 'touch: a drag held at the bottom edge scrolls the page',
    device: 'phone',
    run: async (rig) => {
      const from = await rig.middle('tile0101')
      await rig.press(from)
      await rig.travel(from, { x: from.x, y: PHONE.height - 12 })
      await rig.page.waitForTimeout(1200)
      assert((await rig.scrollTop()) > 60, `scrolled ${await rig.scrollTop()} px`)
      await rig.lift()
      await rig.page.waitForTimeout(SETTLE_MS)
      assert((await rig.placeOf('tile0101')).section !== 'kitchen1', 'still in its section')
      await rig.drawnAsTheModelSays()
    },
  },
  {
    name: 'touch: a vertical swipe over a tile scrolls',
    device: 'phone',
    run: async (rig) => {
      const from = await rig.middle('tile0105')
      await rig.press(from, 30)
      await rig.travel(from, { x: from.x, y: from.y - 220 })
      await rig.lift()
      await rig.page.waitForTimeout(SETTLE_MS)
      const top = await rig.scrollTop()
      assert(top > 100, `scrolled ${top} px`)
      equal((await rig.facts()).calls, [], 'reports')
    },
  },
  {
    name: 'touch: a long press drags, the page stays',
    device: 'phone',
    run: async (rig) => {
      await rig.drag('tile0101', { x: 0, y: 104 })
      equal(await rig.scrollTop(), 0, 'scroll')
      equal((await rig.placeOf('tile0101')).rect, [0, 1, 2, 1], 'place')
    },
  },
  {
    name: 'touch: resize a tile and a section by their corners',
    device: 'phone',
    query: 'select=tile0101',
    run: async (rig) => {
      const step = await column(rig, 'tile0101', 2)
      await rig.pull('tile0101', 'se', { x: step * 2, y: 0 })
      equal((await rig.placeOf('tile0101')).rect, [0, 0, 4, 1], 'tile')
      rig.carried = new Set(['tile0101', 'tile0102', 'tile0103', 'tile0104', 'tile0105'])
      await rig.pull('kitchen1', 'se', { x: -step, y: 0 })
      equal(await rig.sectionAt('kitchen1'), [0, 0, 3], 'section')
      equal(await rig.scrollTop(), 0, 'scroll')
    },
  },
]

async function open(browser: Browser, check: Check): Promise<readonly [BrowserContext, Rig]> {
  const touch = check.device === 'phone'
  const context = await browser.newContext({
    viewport: touch ? PHONE : DESKTOP,
    hasTouch: touch,
    isMobile: touch,
    colorScheme: 'dark',
  })
  await context.addInitScript('globalThis.__name = (f) => f')
  const page = await context.newPage()
  page.setDefaultTimeout(120_000)
  await page.goto(`http://127.0.0.1:${PORT}/grid-canvas-preview?theme=dark&${check.query ?? ''}`)
  await page.waitForSelector('[data-tile]')
  await page.waitForTimeout(SETTLE_MS)
  return [context, new Rig(page, await context.newCDPSession(page), touch)]
}

async function shoot(browser: Browser, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, viewport] of Object.entries({ desktop: DESKTOP, phone: PHONE })) {
    for (const theme of ['dark', 'light'] as const) {
      const page = await browser.newPage({ viewport, colorScheme: theme })
      await page.addInitScript('globalThis.__name = (f) => f')
      for (const mode of ['edit', 'view', 'drag'] as const) {
        const query = `theme=${theme}&mode=${mode}&select=tile0103`
        await page.goto(`http://127.0.0.1:${PORT}/grid-canvas-preview?${query}`)
        await page.waitForSelector('[data-tile]')
        await page.mouse.move(0, 0)
        if (mode === 'drag') {
          const box = await page.locator('[data-tile="tile0101"]').boundingBox()
          if (!box) throw new Error('no tile to drag')
          await page.mouse.move(box.x + 60, box.y + 20)
          await page.mouse.down()
          await page.mouse.move(box.x + 90, box.y + 170, { steps: 8 })
        }
        await page.waitForTimeout(SETTLE_MS)
        await page.screenshot({ path: path.join(dir, `${name}-${theme}-${mode}.png`) })
        if (mode === 'drag') await page.mouse.up()
      }
      await page.close()
    }
  }
}

function option(name: string): string | null {
  const at = process.argv.indexOf(name)
  return at < 0 ? null : (process.argv[at + 1] ?? null)
}

async function main(): Promise<void> {
  const { chromium } = await import('playwright')
  const { createServer } = await import('vite')
  const cacheDir = path.join(os.tmpdir(), `grid-canvas-check-${process.pid}`)
  const server = await createServer({
    configFile: path.join(HARNESS, 'vite.config.ts'),
    cacheDir,
    server: { port: PORT },
  })
  await server.listen()
  await server.warmupRequest('/main.tsx')
  const browser = await chromium.launch()
  try {
    const only = option('--only')
    const shots = option('--shots')
    for (const check of CHECKS.filter(({ name }) => only === null || name.includes(only))) {
      const [context, rig] = await open(browser, check)
      try {
        await check.run(rig)
        console.log(`PASS  ${check.name}`)
      } catch (error) {
        process.exitCode = 1
        console.log(`FAIL  ${check.name}\n      ${error instanceof Error ? error.message : error}`)
      } finally {
        await context.close()
      }
    }
    if (shots !== null) await shoot(browser, shots)
  } finally {
    await browser.close()
    await server.close()
    fs.rmSync(cacheDir, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
