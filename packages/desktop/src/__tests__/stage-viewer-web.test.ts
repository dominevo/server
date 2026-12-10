import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stageViewerWeb } from '../../scripts/stage-viewer-web.mjs'

let tmp: string
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-viewer-'))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

function makeExport(): string {
  const dist = path.join(tmp, 'viewer', 'dist')
  fs.mkdirSync(path.join(dist, '_expo', 'static'), { recursive: true })
  fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>')
  fs.writeFileSync(path.join(dist, '_expo', 'static', 'app.js'), 'x')
  fs.writeFileSync(path.join(tmp, 'viewer', 'package.json'), JSON.stringify({ version: '2.0.0' }))
  return dist
}

describe('stageViewerWeb', () => {
  it('copies the export, replacing a previous staging, and writes the manifest through the writer', () => {
    const from = makeExport()
    const to = path.join(tmp, 'viewer-web')
    fs.mkdirSync(to)
    fs.writeFileSync(path.join(to, 'stale.js'), 'old')
    const written: unknown[] = []
    const writer = Object.assign(
      (args: { root: string; version: string; files: string[] }) => {
        written.push(args)
        return { version: args.version, bridgeContract: 1, files: {} }
      },
      { listFiles: (root: string) => fs.readdirSync(root).sort() },
    )
    const manifest = stageViewerWeb({ from, to, manifestWriter: writer })
    expect(fs.existsSync(path.join(to, 'index.html'))).toBe(true)
    expect(fs.readFileSync(path.join(to, '_expo', 'static', 'app.js'), 'utf8')).toBe('x')
    expect(fs.existsSync(path.join(to, 'stale.js'))).toBe(false)
    expect(manifest).toMatchObject({ version: '2.0.0' })
    expect(written).toHaveLength(1)
  })

  it('stages a symlinked file as a real file, so nothing in the bundle points outside it', () => {
    const from = makeExport()
    const outside = path.join(tmp, 'outside.txt')
    fs.writeFileSync(outside, 'secret')
    fs.symlinkSync(outside, path.join(from, 'link.txt'))
    const to = path.join(tmp, 'viewer-web')
    stageViewerWeb({ from, to, manifestWriter: null })
    expect(fs.lstatSync(path.join(to, 'link.txt')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(to, 'link.txt'), 'utf8')).toBe('secret')
  })

  it('refuses a directory that is not a viewer export', () => {
    const from = path.join(tmp, 'empty')
    fs.mkdirSync(from)
    expect(() => stageViewerWeb({ from, to: path.join(tmp, 'out'), manifestWriter: null })).toThrow(
      /no index\.html/,
    )
    expect(fs.existsSync(path.join(tmp, 'out'))).toBe(false)
  })
})
