#!/usr/bin/env tsx
/**
 * npm run ui:shots:bars -- [--browser chromium|webkit]
 *
 * The bars of the large controls under a finger, on the phone page of the demo dashboard: a scroll
 * that starts on a bar never reaches a device, and a drag or a tap reaches it once. Exit 1 when a
 * check fails.
 *
 * Chromium takes real touches (the browser itself decides to scroll). WebKit has no such door here:
 * its taps are real, its drags are the pointer events a finger makes, with the `pointercancel` the
 * browser sends when it scrolls. That a finger really scrolls there is only seen on a phone.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BrowserType, Page } from 'playwright'

const HARNESS = path.resolve(import.meta.dirname, 'harness')
const PORT = 5198
const PHONE = { width: 390, height: 844 }
const ROUTE = '/dashboard/dash1?dashboards=large&as=person&fx=dashboards&theme=dark'
const FRAME_MS = 16
/** Longer than the bar needs to be taken by a resting finger. */
const REST_MS = 280
const SETTLE_MS = 500

interface Point {
  readonly x: number
  readonly y: number
}

interface Hand {
  readonly down: (at: Point) => Promise<void>
  readonly move: (at: Point) => Promise<void>
  readonly up: (at: Point) => Promise<void>
  /** `false`: the browser scrolls by itself; `true`: the check says that it did. */
  readonly tellsScroll: boolean
  readonly takenBack: (at: Point) => Promise<void>
}

const BARS = [
  { name: 'Level', sideways: 50 },
  { name: 'How far open', sideways: 50 },
  { name: 'Speed', sideways: 50 },
  { name: 'Volume', sideways: 60 },
] as const

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function chromiumHand(page: Page): Promise<Hand> {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] })
  return {
    down: async (at) => void (await send('touchStart', at)),
    move: async (at) => void (await send('touchMove', at)),
    up: async () => void (await send('touchEnd')),
    tellsScroll: false,
    takenBack: async () => undefined,
  }
}

function syntheticHand(page: Page): Hand {
  const fire = (type: string, { x, y }: Point): Promise<void> =>
    page.evaluate(
      ([kind, clientX, clientY]) => {
        const held: unknown = Reflect.get(window, '__pressed')
        const target = held instanceof Element ? held : document.elementFromPoint(clientX, clientY)
        if (kind === 'pointerdown') Reflect.set(window, '__pressed', target)
        if (kind === 'pointerup' || kind === 'pointercancel') {
          Reflect.deleteProperty(window, '__pressed')
        }
        target?.dispatchEvent(
          new PointerEvent(kind, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            pointerType: 'touch',
            isPrimary: true,
            button: kind === 'pointermove' ? -1 : 0,
            clientX,
            clientY,
          }),
        )
      },
      [type, x, y] as const,
    )
  return {
    down: (at) => fire('pointerdown', at),
    move: (at) => fire('pointermove', at),
    up: (at) => fire('pointerup', at),
    tellsScroll: true,
    takenBack: (at) => fire('pointercancel', at),
  }
}

class Rig {
  constructor(
    readonly page: Page,
    private readonly hand: Hand,
  ) {}

  commands(): Promise<readonly unknown[]> {
    return this.page.evaluate(() => {
      const asked: unknown = Reflect.get(window, '__commands')
      return Array.isArray(asked) ? asked : []
    })
  }

  forget(): Promise<void> {
    return this.page.evaluate(() => void Reflect.set(window, '__commands', []))
  }

  private bar(name: string) {
    return this.page.getByRole('slider', { name, exact: true }).first()
  }

  /** The middle of a bar, once it is on the screen with room to scroll both ways. */
  async middle(name: string): Promise<Point> {
    await this.bar(name).evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await this.page.waitForTimeout(SETTLE_MS)
    const box = await this.bar(name).boundingBox()
    assert(box !== null, `${name} is not drawn`)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  async top(name: string): Promise<number> {
    return (await this.bar(name).boundingBox())?.y ?? Number.NaN
  }

  said(name: string): Promise<string | null> {
    return this.bar(name).getAttribute('aria-valuetext')
  }

  async drag(from: Point, by: Point, restMs = 0, scrolls = false): Promise<void> {
    const steps = 12
    const at = (i: number): Point => ({
      x: from.x + (by.x * i) / steps,
      y: from.y + (by.y * i) / steps,
    })
    await this.hand.down(from)
    await this.page.waitForTimeout(restMs)
    for (let i = 1; i <= steps; i += 1) {
      await this.hand.move(at(i))
      await this.page.waitForTimeout(FRAME_MS)
      if (scrolls && this.hand.tellsScroll && i === 3) return this.hand.takenBack(at(i))
    }
    await this.hand.up(at(steps))
  }

  async sheetIsOpen(): Promise<boolean> {
    await this.page.waitForTimeout(SETTLE_MS)
    return new URL(this.page.url()).searchParams.has('detail')
  }
}

interface Check {
  readonly name: string
  readonly run: (rig: Rig, scrollsByItself: boolean) => Promise<void>
}

const CHECKS: readonly Check[] = BARS.flatMap(({ name, sideways }): readonly Check[] => [
  ...[0, 90].map(
    (restMs): Check => ({
      name: `${name}: a scroll that starts on it after ${restMs} ms changes nothing`,
      run: async (rig, scrollsByItself) => {
        const from = await rig.middle(name)
        const [before, said] = [await rig.top(name), await rig.said(name)]
        await rig.drag(from, { x: 4, y: -160 }, restMs, true)
        assert(!(await rig.sheetIsOpen()), 'the detail opened')
        const asked = await rig.commands()
        assert(asked.length === 0, `sent ${JSON.stringify(asked)}`)
        assert((await rig.said(name)) === said, 'another value is shown')
        if (scrollsByItself) {
          const moved = before - (await rig.top(name))
          assert(moved > 60, `the page did not scroll (${moved} px)`)
        }
      },
    }),
  ),
  {
    name: `${name}: a drag that starts sideways sends once and opens nothing`,
    run: async (rig) => {
      const from = await rig.middle(name)
      const before = await rig.top(name)
      await rig.drag(from, { x: sideways, y: name === 'Volume' ? 0 : -40 })
      assert(!(await rig.sheetIsOpen()), 'the detail opened')
      const asked = await rig.commands()
      assert(asked.length === 1, `sent ${JSON.stringify(asked)}`)
      assert(Math.abs((await rig.top(name)) - before) < 2, 'the page scrolled')
    },
  },
  {
    name: `${name}: a finger that rests takes it, and the page stays`,
    run: async (rig) => {
      const from = await rig.middle(name)
      const before = await rig.top(name)
      await rig.drag(from, name === 'Volume' ? { x: 40, y: 30 } : { x: 0, y: -50 }, REST_MS)
      const asked = await rig.commands()
      assert(asked.length === 1, `sent ${JSON.stringify(asked)}`)
      assert(Math.abs((await rig.top(name)) - before) < 2, 'the page scrolled')
    },
  },
  {
    name: `${name}: a tap sends once and opens nothing`,
    run: async (rig) => {
      const { x, y } = await rig.middle(name)
      await rig.page.touchscreen.tap(x, y + (name === 'Volume' ? 0 : 20))
      assert(!(await rig.sheetIsOpen()), 'the detail opened')
      const asked = await rig.commands()
      assert(asked.length === 1, `sent ${JSON.stringify(asked)}`)
    },
  },
])

const BESIDE: Check = {
  name: 'a tap beside the controls opens the detail and sends nothing',
  run: async (rig) => {
    const { y } = await rig.middle('Level')
    const title = await rig.page
      .locator('p', { hasText: /^Lamp$/ })
      .last()
      .boundingBox()
    assert(title !== null && title.y < y, 'no name above the bar')
    await rig.page.touchscreen.tap(title.x + 10, title.y + title.height / 2)
    assert(await rig.sheetIsOpen(), 'nothing opened')
    assert((await rig.commands()).length === 0, 'something was sent')
  },
}

async function runIn(type: BrowserType): Promise<void> {
  const browser = await type.launch()
  const real = type.name() === 'chromium'
  try {
    for (const check of [...CHECKS, BESIDE]) {
      const context = await browser.newContext({
        viewport: PHONE,
        hasTouch: true,
        locale: 'en-US',
        ...(real && { isMobile: true }),
      })
      await context.addInitScript('globalThis.__name = (f) => f')
      const page = await context.newPage()
      try {
        await page.goto(`http://127.0.0.1:${PORT}${ROUTE}`)
        await page.locator('[data-segment]').first().waitFor()
        const rig = new Rig(page, real ? await chromiumHand(page) : syntheticHand(page))
        await rig.forget()
        await check.run(rig, real)
        console.log(`PASS  ${type.name()}  ${check.name}`)
      } catch (error) {
        process.exitCode = 1
        const why = error instanceof Error ? error.message : String(error)
        console.log(`FAIL  ${type.name()}  ${check.name}\n      ${why}`)
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
}

async function main(): Promise<void> {
  const { chromium, webkit } = await import('playwright')
  const { createServer } = await import('vite')
  const at = process.argv.indexOf('--browser')
  const only = at < 0 ? null : process.argv[at + 1]
  const cacheDir = path.join(os.tmpdir(), `value-bar-check-${process.pid}`)
  const server = await createServer({
    configFile: path.join(HARNESS, 'vite.config.ts'),
    cacheDir,
    server: { port: PORT },
  })
  await server.listen()
  await server.warmupRequest('/main.tsx')
  try {
    for (const type of [chromium, webkit]) {
      if (only === null || only === type.name()) await runIn(type)
    }
  } finally {
    await server.close()
    fs.rmSync(cacheDir, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
