import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { relocateVendorAssets } from '../../packages/desktop/scripts/lib/relocate-vendor-assets.mjs'
import { stageViewerWeb } from '../../packages/desktop/scripts/stage-viewer-web.mjs'
import { checkBundleShippable } from '../check-viewer-bundle-shippable.js'

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'viewer-export-'))
  const icon = join(root, 'assets/node_modules/@react-navigation/elements/lib/assets')
  mkdirSync(icon, { recursive: true })
  writeFileSync(join(icon, 'back-icon.abc.png'), 'png')
  mkdirSync(join(root, '_expo'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<html></html>')
  writeFileSync(
    join(root, '_expo/app.js'),
    'm.exports={uri:"/assets/node_modules/@react-navigation/elements/lib/assets/back-icon.abc.png"}',
  )
  writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}')
  return root
}

describe('viewer bundle shippable', () => {
  it('flags a raw Expo export (node_modules segment)', () => {
    expect(checkBundleShippable(fixture()).join('\n')).toContain('node_modules')
  })

  it('flags a stale reference even when the directory is gone, and ignores unrelated node_modules text', () => {
    const root = mkdtempSync(join(tmpdir(), 'viewer-ref-'))
    writeFileSync(join(root, 'a.js'), 'x="/assets/node_modules/a/b.png"')
    expect(checkBundleShippable(root).join('\n')).toContain('still references assets/node_modules')
    writeFileSync(join(root, 'a.js'), '// <appRoot>/node_modules/ is documented here')
    expect(checkBundleShippable(root)).toEqual([])
  })

  it('relocates the directory and every reference', () => {
    const root = fixture()
    expect(relocateVendorAssets(root)).toBe(1)
    expect(checkBundleShippable(root)).toEqual([])
    expect(readFileSync(join(root, '_expo/app.js'), 'utf8')).toContain(
      '/assets/vendor-modules/@react-navigation',
    )
    expect(
      readFileSync(
        join(root, 'assets/vendor-modules/@react-navigation/elements/lib/assets/back-icon.abc.png'),
        'utf8',
      ),
    ).toBe('png')
  })

  it('stageViewerWeb writes the manifest AFTER the relocation', () => {
    const src = fixture()
    const dist = join(src, 'dist')
    mkdirSync(dist)
    // stage from a dist dir beside a package.json
    for (const rel of ['index.html']) writeFileSync(join(dist, rel), '<html></html>')
    mkdirSync(join(dist, '_expo'))
    writeFileSync(join(dist, '_expo/app.js'), 'x="/assets/node_modules/a/b.png"')
    mkdirSync(join(dist, 'assets/node_modules/a'), { recursive: true })
    writeFileSync(join(dist, 'assets/node_modules/a/b.png'), 'png')
    const to = join(src, 'out')
    const manifestWriter = Object.assign(
      (a: { root: string; files: string[] }) => {
        writeFileSync(
          join(a.root, 'viewer-manifest.json'),
          JSON.stringify({ files: a.files.map((p) => ({ path: p })) }),
        )
        return { files: a.files }
      },
      { listFiles: (r: string) => checkRaw(r) },
    )
    function checkRaw(r: string): string[] {
      const out: string[] = []
      const walk = (d: string, pre: string): void => {
        for (const n of readdirSync(d)) {
          const f = join(d, n)
          if (statSync(f).isDirectory()) walk(f, `${pre}${n}/`)
          else out.push(`${pre}${n}`)
        }
      }
      walk(r, '')
      return out
    }
    stageViewerWeb({ from: dist, to, manifestWriter })
    expect(checkBundleShippable(to)).toEqual([])
    expect(readFileSync(join(to, 'viewer-manifest.json'), 'utf8')).toContain(
      'assets/vendor-modules/a/b.png',
    )
  })
})
