import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FAMILY_ICONS } from '../family.js'
import { assembleIcon } from '../kit.js'
import { previewIcons } from '../preview.js'
import { loadIconRenderer, type RendererLoad } from '../render.js'

const good = assembleIcon({
  label: 'Sample',
  body: '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>',
})
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47])

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})
function outDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icon-preview-spec-'))
  made.push(dir)
  return dir
}

const withoutRenderer = (): Promise<RendererLoad> =>
  loadIconRenderer(() => Promise.reject(new Error("Cannot find package 'sharp'")))

function read(file: string | null): Buffer {
  if (file === null) throw new Error('no file')
  return fs.readFileSync(file)
}

describe('preview_icons', () => {
  it('draws a PNG and an HTML sheet with the proposals and the family', async () => {
    const result = await previewIcons({
      proposals: [{ label: 'Idea one', svg: good }],
      outDir: outDir(),
    })
    expect(result.ok).toBe(true)
    expect(result.renderer).toEqual({ status: 'available', package: 'sharp' })
    const png = read(result.pngFile)
    expect(png.subarray(0, 4)).toEqual(PNG_SIGNATURE)
    // Six columns of 148; ten icons make two rows of 224, once per theme.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([888, 896])
    const html = read(result.htmlFile).toString('utf8')
    expect(html.match(/<figure class="proposal">/g)).toHaveLength(2)
    expect(html.match(/<img /g)).toHaveLength((FAMILY_ICONS.length + 1) * 4)
  })

  it('puts nothing in the HTML that is fetched from outside or runs', async () => {
    const result = await previewIcons({
      proposals: [{ label: 'Idea one', svg: good }],
      outDir: outDir(),
    })
    const html = read(result.htmlFile).toString('utf8')
    expect(html).not.toMatch(/<script|https?:|src="(?!data:image\/svg\+xml;base64,)/)
  })

  it('says what to install without the renderer, and still writes the HTML sheet', async () => {
    const result = await previewIcons({
      proposals: [{ label: 'Idea one', svg: good }],
      outDir: outDir(),
      loadRenderer: withoutRenderer,
    })
    expect(result.renderer).toEqual({
      status: 'not-available',
      package: 'sharp',
      install: expect.stringContaining('npm install'),
      reason: "Cannot find package 'sharp'",
    })
    expect(result.pngFile).toBeNull()
    expect(read(result.htmlFile).toString('utf8')).toContain('Idea one')
  })

  it('leaves a refused proposal off the sheet and says why', async () => {
    const result = await previewIcons({
      proposals: [
        { label: 'Good', svg: good },
        { label: 'Bad', svg: good.replace('<rect', '<script/><rect') },
      ],
      withFamily: false,
      outDir: outDir(),
    })
    expect(result.ok).toBe(false)
    expect(result.proposals.map(({ label, shown }) => ({ label, shown }))).toEqual([
      { label: 'Good', shown: true },
      { label: 'Bad', shown: false },
    ])
    expect(result.proposals[1]?.findings[0]?.code).toBe('element-not-allowed')
    expect(read(result.htmlFile).toString('utf8')).not.toContain('Bad')
  })

  it('writes nothing when every proposal is refused', async () => {
    const dir = outDir()
    const result = await previewIcons({ proposals: [{ label: 'Bad', svg: '<b/>' }], outDir: dir })
    expect(result).toMatchObject({ ok: false, htmlFile: null, pngFile: null })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('measures the pixels: a small drawing is faint at 40 px', async () => {
    const tiny = assembleIcon({
      label: 'Tiny',
      body: '<rect x="30" y="20" width="3" height="3" fill="url(#dg)"/>',
      ring: { cy: 44, rx: 8, ry: 2 },
    })
    const result = await previewIcons({
      proposals: [
        { label: 'Good', svg: good },
        { label: 'Tiny', svg: tiny },
      ],
      withFamily: false,
      outDir: outDir(),
    })
    expect(result.proposals[0]?.findings).toEqual([])
    expect(result.proposals[1]?.findings.map((f) => f.code)).toEqual([
      'faint-on-light',
      'faint-on-dark',
    ])
  })

  it('refuses a label with markup, and too many proposals', async () => {
    await expect(
      previewIcons({ proposals: [{ label: '<b>', svg: good }], outDir: outDir() }),
    ).rejects.toThrow(/label/)
    await expect(
      previewIcons({ proposals: Array.from({ length: 7 }, () => ({ label: 'A', svg: good })) }),
    ).rejects.toThrow(/1 to 6/)
  })
})
