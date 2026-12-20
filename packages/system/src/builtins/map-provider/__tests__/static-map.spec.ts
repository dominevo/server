/**
 * The static picture (planning#1383): a real PNG of the asked size, the credit line drawn on it,
 * markers drawn, a failed tile reported as `failed` (never a blank picture), nothing to look at
 * reported as `invalid`.
 *
 * Disarm: remove the attribution layer from `renderStaticMap` and the attribution row sees two
 * identical pictures; return a blank background for a failed tile and the failed row sees ok.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { attributionSvg, renderStaticMap } from '../static-map.js'
import { makeTileWorld } from './support.js'

const BASE = {
  view: { kind: 'center' as const, center: { latitude: 41.9, longitude: 12.5 }, zoom: 12 },
  widthPx: 300,
  heightPx: 200,
  scale: 1 as const,
  theme: 'light' as const,
  markers: [],
}

async function pixels(png: Buffer): Promise<Buffer> {
  return sharp(png).raw().toBuffer()
}

describe('renderStaticMap', () => {
  it('returns a PNG of the asked dimensions', async () => {
    const w = await makeTileWorld({})
    const out = await renderStaticMap(BASE, { tiles: w.client, attribution: '© Maps', maxZoom: 19 })
    if (!out.ok) throw new Error('expected a picture')
    const meta = await sharp(out.png).metadata()
    expect(meta).toMatchObject({ format: 'png', width: 300, height: 200 })
    expect([out.width, out.height]).toEqual([300, 200])
  })

  it('doubles the pixels at scale 2', async () => {
    const w = await makeTileWorld({})
    const out = await renderStaticMap({ ...BASE, scale: 2 }, { tiles: w.client, attribution: 'x', maxZoom: 19 })
    if (!out.ok) throw new Error('expected a picture')
    expect(await sharp(out.png).metadata()).toMatchObject({ width: 600, height: 400 })
  })

  it('draws the credit line on the picture', async () => {
    const w = await makeTileWorld({})
    const credited = await renderStaticMap(BASE, { tiles: w.client, attribution: '© Maps', maxZoom: 19 })
    const bare = await renderStaticMap(BASE, { tiles: w.client, attribution: '', maxZoom: 19 })
    if (!credited.ok || !bare.ok) throw new Error('expected pictures')
    expect((await pixels(credited.png)).equals(await pixels(bare.png))).toBe(false)
  })

  it('draws a marker', async () => {
    const w = await makeTileWorld({})
    const context = { tiles: w.client, attribution: '', maxZoom: 19 }
    const plain = await renderStaticMap(BASE, context)
    const marked = await renderStaticMap(
      { ...BASE, markers: [{ kind: 'current', latitude: 41.9, longitude: 12.5 }] },
      context,
    )
    if (!plain.ok || !marked.ok) throw new Error('expected pictures')
    expect((await pixels(plain.png)).equals(await pixels(marked.png))).toBe(false)
  })

  it('reports failed when a tile cannot be had', async () => {
    const w = await makeTileWorld({ reply: () => ({ status: 500 }) })
    const out = await renderStaticMap(BASE, { tiles: w.client, attribution: 'x', maxZoom: 19 })
    expect(out).toEqual({ ok: false, reason: 'failed' })
  })

  it('reports invalid when fit-markers has no marker', async () => {
    const w = await makeTileWorld({})
    const out = await renderStaticMap(
      { ...BASE, view: { kind: 'fit-markers' } },
      { tiles: w.client, attribution: 'x', maxZoom: 19 },
    )
    expect(out).toEqual({ ok: false, reason: 'invalid' })
    expect(w.requests).toHaveLength(0)
  })

  it('fits the markers it is given', async () => {
    const w = await makeTileWorld({})
    const out = await renderStaticMap(
      {
        ...BASE,
        view: { kind: 'fit-markers' },
        markers: [
          { kind: 'current', latitude: 41.9, longitude: 12.5 },
          { kind: 'stay', latitude: 41.95, longitude: 12.55 },
        ],
      },
      { tiles: w.client, attribution: 'x', maxZoom: 19 },
    )
    expect(out.ok).toBe(true)
  })
})

describe('attributionSvg', () => {
  it('escapes the text it draws', () => {
    const svg = attributionSvg('A & <b> "q"', 300, 200, 1).toString()
    expect(svg).toContain('A &amp; &lt;b&gt; &quot;q&quot;')
    expect(svg).not.toContain('<b>')
  })
})
